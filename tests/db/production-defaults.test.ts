// With no feature variables set on a Vercel production deployment, every platform feature is on
// until an admin switches it off (/admin/ozellikler), a variable set to "0" forces a feature off,
// and every class and assignment setting still starts at its safe default. Synthetic data only.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { assignment, auditEvent, classroom } from "@/db/schema";
import { DEFAULT_PLATFORM_FEATURES } from "@/lib/platform-features";
import { setPlatformFeatureAction } from "@/server/actions/platform-features";
import { agentPlatformAllowed, agentPlatformEnabled, getAgentPolicy } from "@/server/agent/config";
import { claudePlannerEnabled } from "@/server/agent/run";
import { assessmentsEnabled, personalizationAllowed } from "@/server/assessments/config";
import { webRobotEnabled } from "@/server/companion/config";
import { imageStorageConfigured, studentImagesEnabled } from "@/server/images/config";
import { transcriptAccessAllowed } from "@/server/privacy/config";
import { miniAssessmentsEnabled, quizAiEnabled } from "@/server/quizzes/config";
import { resourcesEnabled } from "@/server/resources/storage";
import { aiMockEnabled } from "@/server/robot/mock";
import { getPlatformFeatureSwitches } from "@/server/platform-features";
import { getSafeguardingSettings } from "@/server/safeguarding/config";
import { form } from "./agent-helpers";
import { signInAs } from "./session-mock";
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
  signInAs(null);
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("a Vercel production deployment with no feature variables", () => {
  it("has every platform feature on (the admin decides), except those that need storage it doesn't have", async () => {
    expect(await getPlatformFeatureSwitches()).toEqual(DEFAULT_PLATFORM_FEATURES);
    expect({
      webRobot: await webRobotEnabled(),
      transcripts: await transcriptAccessAllowed(),
      imageStorage: imageStorageConfigured(),
      studentImages: await studentImagesEnabled(),
      assessments: await assessmentsEnabled(),
      personalization: await personalizationAllowed(),
      resources: await resourcesEnabled(),
      miniAssessments: await miniAssessmentsEnabled(),
      miniAssessmentAi: await quizAiEnabled(),
      agent: await agentPlatformEnabled(),
      claudePlanner: claudePlannerEnabled(),
    }).toEqual({
      webRobot: true,
      transcripts: true,
      imageStorage: false,
      studentImages: false,
      assessments: true,
      personalization: true,
      resources: false,
      miniAssessments: true,
      miniAssessmentAi: true,
      agent: true,
      claudePlanner: false,
    });
    // With a private Blob store configured, photos and resources follow the admin switch too.
    process.env.IMAGE_STORAGE = "vercel-blob";
    process.env.RESOURCE_STORAGE = "vercel-blob";
    expect([await studentImagesEnabled(), await resourcesEnabled()]).toEqual([true, true]);
  });

  it("lets a deployment variable set to 0 force a feature off, whatever the admin chose", async () => {
    process.env.WEB_ROBOT_ENABLED = "0";
    process.env.ASSESSMENTS_ENABLED = "0";
    process.env.AGENTIC_ENABLED = "0";
    expect(await webRobotEnabled()).toBe(false);
    expect(await assessmentsEnabled()).toBe(false);
    expect(await personalizationAllowed()).toBe(false); // depends on assessments
    expect(agentPlatformAllowed()).toBe(false);
    expect(await agentPlatformEnabled()).toBe(false);
  });

  it("lets only an admin switch features, and the switch applies on the next check", async () => {
    const admin = await createUser("admin");
    const teacher = await createUser("teacher");
    signInAs(teacher);
    await expect(setPlatformFeatureAction({}, form({ feature: "webRobot", enabled: "false" }))).rejects.toThrow(/REDIRECT/);
    expect(await webRobotEnabled()).toBe(true);

    signInAs(admin);
    expect((await setPlatformFeatureAction({}, form({ feature: "nope", enabled: "false" }))).error).toBeTruthy();
    expect((await setPlatformFeatureAction({}, form({ feature: "webRobot", enabled: "false" }))).success).toBeTruthy();
    expect((await setPlatformFeatureAction({}, form({ feature: "miniAssessmentAi", enabled: "false" }))).success).toBeTruthy();
    expect((await setPlatformFeatureAction({}, form({ feature: "agentic", enabled: "false" }))).success).toBeTruthy();
    expect(await webRobotEnabled()).toBe(false);
    expect(await quizAiEnabled()).toBe(false);
    expect(await miniAssessmentsEnabled()).toBe(true);
    expect(await agentPlatformEnabled()).toBe(false);
    expect((await getAgentPolicy()).studentRunsPerDay).toBe(40); // budgets untouched

    expect((await setPlatformFeatureAction({}, form({ feature: "webRobot", enabled: "true" }))).success).toBeTruthy();
    expect(await webRobotEnabled()).toBe(true);
    expect(await quizAiEnabled()).toBe(false); // other switches kept

    process.env.TRANSCRIPT_ACCESS_ENABLED = "0";
    expect((await setPlatformFeatureAction({}, form({ feature: "transcriptAccess", enabled: "true" }))).error).toMatch(/TRANSCRIPT_ACCESS_ENABLED=0/);

    const audits = await db.select().from(auditEvent).where(eq(auditEvent.action, "platform.feature_changed"));
    expect(audits).toHaveLength(4);
    expect(audits.find((a) => a.targetId === "agentic")?.details).toEqual({ from: true, to: false });
  });

  it("never uses mock AI in production, even if the variable is set by mistake", () => {
    process.env.ROBOT_AI_MOCK = "1";
    expect(aiMockEnabled()).toBe(false);
    process.env.VERCEL_ENV = "preview";
    expect(aiMockEnabled()).toBe(true);
  });

  it("keeps the real Claude planner off unless explicitly set", async () => {
    expect(claudePlannerEnabled()).toBe(false);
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
