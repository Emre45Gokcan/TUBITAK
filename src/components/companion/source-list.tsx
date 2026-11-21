import { BookOpenIcon } from "lucide-react";
import { type CitedSource, sourceLocation } from "@/lib/resources";

/**
 * The sources a robot reply cited: the teacher's title, page or section, and a short excerpt.
 * Never a link to the file: students don't get teachers' files.
 */
export function SourceList({ sources }: { sources: CitedSource[] }) {
  if (!sources.length) return null;
  return (
    <div className="grid gap-1.5 border-t pt-1.5" data-testid="reply-sources">
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <BookOpenIcon className="size-3.5" aria-hidden />
        Öğretmeninin kaynakları
      </span>
      <ul className="grid gap-1.5">
        {sources.map((source) => {
          const where = sourceLocation(source);
          return (
            <li key={source.label} className="grid gap-0.5 text-xs">
              <span className="font-medium">
                {source.title}
                {where && <span className="font-normal text-muted-foreground"> · {where}</span>}
              </span>
              <q className="text-muted-foreground">{source.excerpt}</q>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
