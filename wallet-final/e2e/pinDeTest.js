'use strict';
// PIN utilisé par tous les parcours e2e. Il doit être ACCEPTÉ par l'app :
// 123456 est refusé (« trop facile à deviner ») et bloquait chaque parcours
// sur l'écran du PIN. Vérifié par test/e2e.pin.test.js.
const TEST_PIN = '294715';

// Après la 2e saisie, l'app chiffre le wallet : moins d'une seconde sur un PC
// récent, plus de 10 s sur une machine lente. On attend la fin réelle plutôt
// qu'un délai fixe, sinon la suite cherche ses boutons sur l'écran du PIN.
async function attendreFinPin(page, delaiMs = 60000) {
  await page.waitForFunction(
    () => !/Choisis un code PIN|Ressaisis le même code/.test(document.body.innerText || ''),
    null,
    { timeout: delaiMs },
  );
}

module.exports = { TEST_PIN, attendreFinPin };
