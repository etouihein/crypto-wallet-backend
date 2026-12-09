'use strict';
// wallet-final/test/derniereDemande.test.js
// ─────────────────────────────────────────────────────────────────
//  Changement de reseau ou de compte pendant une lecture : la reponse
//  de l'ancien reseau ne doit jamais ecraser les soldes, l'historique ou
//  les jetons ajoutes du reseau affiche.
//  USAGE : npm run test:lib
// ─────────────────────────────────────────────────────────────────

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { creerSuiviDemandes } = require('../lib/derniereDemande');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');

function corpsDe(nom) {
  const debut = app.indexOf(`const ${nom} = useCallback(`);
  assert.ok(debut > 0, `${nom} introuvable dans App.js`);
  return app.slice(debut, app.indexOf('\n  }, [', debut));
}

// Chaque lecture distante (« const x = await ... ») doit etre suivie d'une
// verification « toujours la derniere demande ? » avant d'ecrire a l'ecran.
function lecturesNonVerifiees(corps) {
  const lignes = corps.split('\n');
  const fautes = [];
  lignes.forEach((l, i) => {
    if (!/const \w+ = await /.test(l)) return;
    let fin = i;
    while (fin < lignes.length - 1 && !/;\s*$/.test(lignes[fin])) fin += 1; // fin de l'instruction
    const suivante = lignes.slice(fin + 1).find((x) => x.trim() && !x.trim().startsWith('//')) || '';
    if (!/estActuelle\(\)/.test(suivante)) fautes.push(l.trim());
  });
  return fautes;
}

test('scenario : Ethereum lent, Arbitrum rapide -> le solde affiche reste celui d\'Arbitrum', async () => {
  const suivi = creerSuiviDemandes();
  const ecran = {};
  const lire = async (reseau, solde, delai) => {
    const estActuelle = suivi.nouvelle();
    await new Promise((r) => setTimeout(r, delai));
    if (!estActuelle()) return;
    ecran.ETH = { reseau, solde };
  };
  await Promise.all([lire('ethereum', '2.0', 30), lire('arbitrum', '0.0', 5)]);
  assert.deepEqual(ecran.ETH, { reseau: 'arbitrum', solde: '0.0' });
});

test('soldes du portefeuille : chaque lecture est verifiee avant affichage', () => {
  const corps = corpsDe('refreshPortfolio');
  assert.match(corps, /estActuelle = portfolioDemandesRef\.current\.nouvelle\(\)/);
  assert.deepEqual(lecturesNonVerifiees(corps), []);
  // Le numero est pris AVANT la sortie du mode detresse : une lecture reelle
  // encore en cours ne peut plus afficher le vrai solde.
  assert.ok(corps.indexOf('nouvelle()') < corps.indexOf('if (isDuressMode) return;'));
});

test("historique : la reponse d'un reseau quitte est ignoree", () => {
  const corps = corpsDe('fetchHistory');
  assert.match(corps, /estActuelle = historiqueDemandesRef\.current\.nouvelle\(\)/);
  assert.deepEqual(lecturesNonVerifiees(corps), []);
});

test('jetons ajoutes : derniere lecture seulement, sans perdre un ajout ou un retrait', () => {
  const corps = corpsDe('refreshCustomTokenBalances');
  assert.match(corps, /if \(!estActuelle\(\)\) return;\s*\n\s*setCustomTokens\(prev =>/);
});

test('suivi : une seule demande en cours reste la derniere', () => {
  const suivi = creerSuiviDemandes();
  const a = suivi.nouvelle();
  assert.equal(a(), true);
  const b = suivi.nouvelle();
  assert.equal(a(), false);
  assert.equal(b(), true);
});
