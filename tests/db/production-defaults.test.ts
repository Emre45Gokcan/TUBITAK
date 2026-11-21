// Phase 9A: with no feature variables set on a Vercel production deployment, every feature added
// in Phases 1-8C is off, and every new database default is the safe one. Synthetic data only.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { assignment, classroom } from "@/db/schema";
import { agentPlatformAllowed, agentPlatformEnabled, getAgentPolicy } from "@/server/agent/config";
import { claudePlannerEnabled } from "@/server/agent/run";
import { assessmentsEnabled, personalizationAllowed } from "@/server/assessments/config";
import { webRobotEnabled } from "@/server/companion/config";
import { imageStorageConfigured, studentImagesEnabled } from "@/server/images/config";
import { transcriptAccessAllowed } from "@/server/privacy/config";
import { miniAssessmentsEnabled, quizAiEnabled } from "@/server/quizzes/config";
import { resourcesEnabled } from "@/server/resources/storage";
import { aiMockEnabled } from "@/server/robot/mock";
import { getSafeguardingSettings } from "@/server/safeguarding/config";
import { count, createClassroom, createPublishedPersona, createUser } from "./helpers";

const FEATURE_VARIABLES = [
  "WEB_ROBOT_ENABLED",
  "TRANSCRIPT_ACCESS_ENABLED",
  "STUDENT_IMAGES_ENABLED",
  "IMAGE_STORAGE",
  "ASSESSMENTS_ENABLED",
  "PERSONALIZATION_ENABLED",
  "RESOURCES_ENABLED",
  "RESOURCE_STORAGE",
  "MINI_ASSESSMENTS_ENABLED",
  "MINI_ASSESSMENT_AI_ENABLED",
  "AGENTIC_ENABLED",
  "AGENT_CLAUDE_PLANNER",
];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of [...FEATURE_VARIABLES, "VERCEL", "VERCEL_ENV", "ROBOT_AI_MOCK"]) saved[key] = process.env[key];
  for (const key of FEATURE_VARIABLES) delete process.env[key];
  process.env.VERCEL = "1";
  process.env.VERCEL_ENV = "production";
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("a Vercel production deployment with no feature variables", () => {
  it("has every Phase 1-8 feature gate off", () => {
    expect({
      webRobot: webRobotEnabled(),
      transcripts: transcriptAccessAllowed(),
      imageStorage: imageStorageConfigured(),
      studentImages: studentImagesEnabled(),
      assessments: assessmentsEnabled(),
      personalization: personalizationAllowed(),
      resources: resourcesEnabled(),
      miniAssessments: miniAssessmentsEnabled(),
      miniAssessmentAi: quizAiEnabled(),
      agent: agentPlatformAllowed(),
      claudePlanner: claudePlannerEnabled(),
    }).toEqual({
      webRobot: false,
      transcripts: false,
      imageStorage: false,
      studentImages: false,
      assessments: false,
      personalization: false,
      resources: false,
      miniAssessments: false,
      miniAssessmentAi: false,
      agent: false,
      claudePlanner: false,
    });
  });

  it("never uses mock AI in production, even if the variable is set by mistake", () => {
    process.env.ROBOT_AI_MOCK = "1";
    expect(aiMockEnabled()).toBe(false);
    process.env.VERCEL_ENV = "preview";
    expect(aiMockEnabled()).toBe(true);
  });

  it("needs two explicit steps for the agent and keeps the real planner off even then", async () => {
    expect((await getAgentPolicy()).enabled).toBe(false);
    expect(await agentPlatformEnabled()).toBe(false);
    process.env.AGENTIC_ENABLED = "1";
    expect(agentPlatformAllowed()).toBe(true);
    expect(await agentPlatformEnabled()).toBe(false); // the admin's platform switch is still off
    process.env.AGENT_CLAUDE_PLANNER = "1";
    expect(claudePlannerEnabled()).toBe(true); // only when explicitly set (it is set nowhere)
  });

  it("starts every new class and assignment setting at its safe default", async () => {
    const teacher = await createUser("teacher");
    const room = await createClassroom(teacher);
    const [settings] = await db.select().from(classroom).where(eq(classroom.id, room.id));
    expect(settings).toMatchObject({
      aiEnabled: false,
      transcriptAccess: false,
      personalizationEnabled: false,
      agentEnabled: false,
      usageLimits: {},
      supportRules: {},
      retentionDays: null,
    });
    const { versionIds } = await createPublishedPersona(teacher);
    const [task] = await db
      .insert(assignment)
      .values({
        classroomId: room.id,
        createdById: teacher.id,
        title: "Sentetik varsayılan ödev",
        instructions: "Sentetik yönerge.",
        subject: "matematik",
        topic: "",
        gradeLevel: 9,
        learningObjective: "Sentetik hedef.",
        personaVersionId: versionIds[0],
        policy: { hintLimit: null, answerPolicy: null, responseLength: null },
      })
      .returning();
    expect(task).toMatchObject({
      publishedAt: null,
      imagesEnabled: false,
      personalization: "off",
      sourcesMode: "off",
      agentEnabled: false,
      agentConfig: null,
    });
  });

  it("keeps safeguarding human review off and grants no research access", async () => {
    expect(await getSafeguardingSettings()).toEqual({ safeReplies: true, review: { enabled: false, basis: "", reviewerIds: [] } });
    expect(await count("platform_setting")).toBe(0);
    expect(await count("research_access")).toBe(0);
  });
});
