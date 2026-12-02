'use strict';

const { randomUUID, randomInt } = require('node:crypto');

// A ramal is a stable, unique identifier for one account. Allocate it when the
// account is created, inside the surrounding transaction. Keep every existing
// number untouched so previously sent messages retain their original labels.
async function ensureExtension(tx, userId) {
  const existing = await tx.prepare('SELECT * FROM extensions WHERE user_id=? LIMIT 1').get(userId);
  if (existing) return existing;

  const rows = await tx.prepare('SELECT extension_number FROM extensions').all();
  const used = new Set(rows.map(row => String(row.extension_number)));
  let available = [];
  for (let number = 100; number <= 999; number++) {
    if (!used.has(String(number))) available.push(number);
  }
  if (!available.length) {
    for (let number = 1000; number <= 9999; number++) {
      if (!used.has(String(number))) available.push(number);
    }
  }
  if (!available.length) throw new Error('Não há ramais disponíveis para novas contas.');

  const extension = { id: `ext-${randomUUID()}`, user_id: userId,
    extension_number: String(available[randomInt(available.length)]) };
  // UNIQUE on extension_number and user_id protects simultaneous assignments;
  // the calling transaction serializes the normal allocation path.
  await tx.prepare('INSERT INTO extensions(id,user_id,extension_number) VALUES(?,?,?)')
    .run(extension.id, extension.user_id, extension.extension_number);
  return extension;
}

module.exports = { ensureExtension };
