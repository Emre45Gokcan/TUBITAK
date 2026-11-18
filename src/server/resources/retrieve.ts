import "server-only";
import { type SQL, sql } from "drizzle-orm";
import { db } from "@/db";
import { RETRIEVAL_LIMITS } from "@/lib/resources";
import type { HistoryMessage } from "@/server/robot/reply-format";
import type { SourceChunk } from "@/server/robot/sources";
import { type SearchTerm, bestExcerpt, requiredMatches, searchTerms } from "./text";

/** Where a turn may look: the assignment and class resolved from the database, never the request. */
export type SourceScope = { assignmentId: string; classroomId: string };

/** One search word as a full-text query: its Turkish stem, or its accent-folded form (prefix for long words). */
function termQuery(term: SearchTerm): SQL {
  // The prefix contains only [a-z0-9] (see searchTerms), so the to_tsquery syntax is fixed here.
  const folded = term.prefix ? sql`to_tsquery('simple', ${`'${term.prefix}':*`})` : sql`plainto_tsquery('simple', ${term.folded})`;
  return sql`(plainto_tsquery('turkish', ${term.lower}) || ${folded})`;
}

/** The search words of a message; for a short follow-up ("peki neden?"), the previous question's too. */
export function queryTerms(text: string, history: HistoryMessage[] = []): SearchTerm[] {
  const terms = searchTerms(text);
  if (terms.length >= 2) return terms;
  const previous = [...history].reverse().find((m) => m.role === "user" && m.content.trim());
  if (!previous) return terms;
  const seen = new Set(terms.map((t) => t.folded));
  return [...terms, ...searchTerms(previous.content).filter((t) => !seen.has(t.folded))].slice(0, RETRIEVAL_LIMITS.maxTerms);
}

export type RankedChunk = {
  chunkId: string;
  resourceId: string;
  resourceVersion: number;
  title: string;
  ordinal: number;
  page: number | null;
  heading: string | null;
  content: string;
  matched: number;
  rank: number;
};

/**
 * Chunks of resources that this assignment may use, ranked by how many search words they
 * contain. The candidate set is decided in SQL alone: resources linked to *this* assignment
 * (assignment_resource), in *this* class (checked on every table), not archived, and the
 * assignment's sources switched on. Student input only supplies search words, never ids.
 */
export async function rankChunks(scope: SourceScope, terms: SearchTerm[], limit: number = RETRIEVAL_LIMITS.candidates): Promise<RankedChunk[]> {
  if (!terms.length) return [];
  const queries = terms.map(termQuery);
  const any = sql.join(queries, sql` || `);
  const matched = sql.join(
    queries.map((q) => sql`(c.tsv @@ ${q})::int`),
    sql` + `,
  );
  const result = await db.execute<{
    chunk_id: string;
    resource_id: string;
    version: number;
    title: string;
    ordinal: number;
    page: number | null;
    heading: string | null;
    content: string;
    matched: number;
    rank: number;
  }>(sql`
    select c.id as chunk_id, r.id as resource_id, r.version, r.title, c.ordinal, c.page, c.heading, c.content,
           (${matched}) as matched, ts_rank_cd(c.tsv, ${any}) as rank
    from resource_chunk c
    join learning_resource r on r.id = c.resource_id and r.classroom_id = c.classroom_id
    join assignment_resource ar on ar.resource_id = r.id and ar.classroom_id = r.classroom_id
    join assignment a on a.id = ar.assignment_id and a.classroom_id = ar.classroom_id
    where a.id = ${scope.assignmentId}
      and a.classroom_id = ${scope.classroomId}
      and c.classroom_id = ${scope.classroomId}
      and a.sources_mode <> 'off'
      and r.archived_at is null
      and c.tsv @@ (${any})
    order by matched desc, rank desc, r.created_at, c.ordinal
    limit ${limit}
  `);
  return result.rows.map((row) => ({
    chunkId: row.chunk_id,
    resourceId: row.resource_id,
    resourceVersion: Number(row.version),
    title: row.title,
    ordinal: Number(row.ordinal),
    page: row.page === null ? null : Number(row.page),
    heading: row.heading,
    content: row.content,
    matched: Number(row.matched),
    rank: Number(row.rank),
  }));
}

/**
 * The chunks sent to the model for one message: at most RETRIEVAL_LIMITS.maxChunks, each matching
 * at least requiredMatches(terms) search words, labelled K1… in rank order. Empty when nothing
 * is relevant enough: the model is then told so, and no citation is possible.
 */
export async function retrieveSources(scope: SourceScope, text: string, history: HistoryMessage[] = []): Promise<SourceChunk[]> {
  const terms = queryTerms(text, history);
  const needed = requiredMatches(terms.length);
  const ranked = (await rankChunks(scope, terms)).filter((c) => c.matched >= needed).slice(0, RETRIEVAL_LIMITS.maxChunks);
  return ranked.map((chunk, index) => ({
    id: `K${index + 1}`,
    resourceId: chunk.resourceId,
    resourceVersion: chunk.resourceVersion,
    title: chunk.title,
    page: chunk.page,
    heading: chunk.heading,
    content: chunk.content,
    excerpt: bestExcerpt(chunk.content, terms),
  }));
}
