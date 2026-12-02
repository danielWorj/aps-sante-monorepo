// Comptes patients sans e-mail (inscription express) : adresse technique
// jamais utilisée pour un envoi ni montrée aux clients.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emailSansAdresse, estEmailFictif } from "../utils/emailFictif.js";

test("adresse technique dérivée du numéro, domaine .invalid", () => {
  assert.equal(emailSansAdresse("237699000000"), "237699000000@sans-email.invalid");
  assert.equal(emailSansAdresse("+237 699 00 00 00"), "237699000000@sans-email.invalid");
  assert.ok(estEmailFictif("237699000000@sans-email.invalid"));
  assert.ok(!estEmailFictif("patient@exemple.com"));
  assert.ok(!estEmailFictif(null));
});
