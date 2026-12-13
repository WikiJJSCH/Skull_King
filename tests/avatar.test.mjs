import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { AVATAR_ICONS, sanitizeAvatar } from "../js/avatar.js";

describe("sanitizeAvatar", () => {
  test("accepte les icônes de la galerie", () => {
    for (const icon of AVATAR_ICONS) {
      assert.deepEqual(sanitizeAvatar(icon), { type: "icon", value: icon });
    }
  });

  test("accepte les icônes des anciennes versions", () => {
    assert.equal(sanitizeAvatar("💀").type, "icon");
    assert.equal(sanitizeAvatar("🏴‍☠️").type, "icon");
  });

  test("accepte une photo encodée en base64", () => {
    const photo = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
    assert.deepEqual(sanitizeAvatar(photo), { type: "photo", value: photo });
  });

  test("renvoie null pour une valeur absente ou d'un autre type", () => {
    for (const value of [undefined, null, "", 42, {}, ["⛵"]]) {
      assert.equal(sanitizeAvatar(value), null);
    }
  });

  test("rejette du HTML à la place d'une icône", () => {
    assert.equal(sanitizeAvatar('<img src=x onerror="alert(1)">'), null);
    assert.equal(sanitizeAvatar("⛵<script>alert(1)</script>"), null);
  });

  test("rejette une photo qui sortirait de l'attribut src", () => {
    assert.equal(sanitizeAvatar('data:image/jpeg;base64,AAAA" onerror="alert(1)'), null);
    assert.equal(sanitizeAvatar("data:image/svg+xml;base64,PHN2Zz4="), null);
    assert.equal(sanitizeAvatar("data:image/jpeg,<svg onload=alert(1)>"), null);
    assert.equal(sanitizeAvatar("javascript:alert(1)"), null);
  });
});
