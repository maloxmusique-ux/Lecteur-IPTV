import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { serverSecret, setVaultReaderForTests } from "../functions/_shared/secrets.ts";

Deno.test("secrets : environnement d'abord, puis Vault, noms limites", async () => {
  const asked: string[] = [];
  setVaultReaderForTests((n) => { asked.push(n); return Promise.resolve(n === "ADMIN_EMAIL" ? " a@b.c " : ""); });
  Deno.env.delete("ADMIN_EMAIL");
  assertEquals(await serverSecret("ADMIN_EMAIL"), "a@b.c");
  Deno.env.set("ADMIN_EMAIL", "env@b.c");
  assertEquals(await serverSecret("ADMIN_EMAIL"), "env@b.c");
  Deno.env.delete("ADMIN_EMAIL");
  await assertRejects(() => serverSecret("STRIPE_SECRET_KEY"));
  assertEquals(asked, ["ADMIN_EMAIL"]);
});

Deno.test("secrets : Vault en panne = erreur, jamais une valeur inventee", async () => {
  setVaultReaderForTests(() => Promise.reject(new Error("vault_unavailable")));
  Deno.env.delete("LICENSE_ED25519_PRIVATE_KEY");
  await assertRejects(() => serverSecret("LICENSE_ED25519_PRIVATE_KEY"));
});
