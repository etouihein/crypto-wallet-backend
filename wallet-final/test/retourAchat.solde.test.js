'use strict';
// Retour d'un achat par carte : « verification automatique en cours » doit
// vraiment relire les soldes du wallet, y compris SOL et BTC.
// Execute le VRAI code de l'effet, lu dans App.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { messageRetourAchat } = require('../lib/retourAchat');

const app = fs.readFileSync(path.join(__dirname, '..', 'App.js'), 'utf8');
const debut = app.indexOf("  // Retour depuis MoonPay/Stripe : confirme l'achat");
const finEffet = app.indexOf('  }, []);\n', debut) + '  }, []);\n'.length;
const corps = app.slice(debut, finEffet);

function page(search) {
  const lectures = []; const minuteurs = new Map(); let no = 0; const refs = []; let monte = false;
  const rendre = (adresses, isDuressMode = false) => {
    let i = 0;
    const env = {
      Platform: { OS: 'web' }, messageRetourAchat, isDuressMode, showAlert: () => {},
      window: { location: { search, pathname: '/' }, history: { replaceState: () => {} } },
      useRef: (v) => { const k = i++; if (!refs[k]) refs[k] = { current: v }; return refs[k]; },
      useEffect: (f) => { if (!monte) { monte = true; f(); } }, // [] : une seule fois
      setInterval: (f) => { minuteurs.set(++no, f); return no; }, clearInterval: (id) => minuteurs.delete(id),
      refreshPortfolio: () => lectures.push(`evm:${adresses.evm}`),
      refreshSolanaBalance: () => lectures.push(`sol:${adresses.sol}`),
      refreshBitcoinBalance: () => lectures.push(`btc:${adresses.btc}`),
    };
    new Function(...Object.keys(env), corps)(...Object.values(env));
  };
  return { lectures, minuteurs, rendre, passer15s: () => [...minuteurs.values()].forEach((f) => f()) };
}

test('achat confirme : les soldes du wallet charge ENSUITE sont relus (EVM, SOL et BTC)', () => {
  assert.ok(debut > 0 && finEffet > debut);
  const p = page('?transactionStatus=completed');
  p.rendre({ evm: '', sol: '', btc: '' }); // chargement de la page : wallet pas encore lu
  p.rendre({ evm: '0xabc', sol: 'So1', btc: 'bc1' });
  p.passer15s();
  assert.deepEqual(p.lectures, ['evm:0xabc', 'sol:So1', 'btc:bc1']);
});

test("6 verifications puis arret ; achat echoue : aucune", () => {
  const p = page('?transactionStatus=pending');
  p.rendre({ evm: '0xabc', sol: 's', btc: 'b' });
  for (let n = 0; n < 10; n += 1) p.passer15s();
  assert.equal(p.lectures.length, 18);
  assert.equal(p.minuteurs.size, 0);
  const e = page('?transactionStatus=failed');
  e.rendre({ evm: '0xabc', sol: 's', btc: 'b' });
  assert.equal(e.minuteurs.size, 0);
});

test('mode detresse : SOL et BTC ne sont jamais lus', () => {
  const p = page('?transactionStatus=completed');
  p.rendre({ evm: '', sol: '', btc: '' });
  p.rendre({ evm: 'leurre', sol: 's', btc: 'b' }, true);
  p.passer15s();
  assert.deepEqual(p.lectures, ['evm:leurre']);
});
