import { test as setup } from "@playwright/test";
import { type UserKey, fixture, signIn, storageState } from "./support";

// Signs each synthetic user in once through the real sign-in form (Better Auth) and saves the session.
for (const user of ["teacher", "otherTeacher", "studentA", "studentB", "outsider", "admin", "researcher"] as UserKey[]) {
  setup(`giriş: ${user}`, async ({ page }) => {
    await signIn(page, fixture().users[user].email);
    await page.context().storageState({ path: storageState(user) });
  });
}
