'use strict';

// Journal du serveur : la cle d'un noeud RPC est masquee QUEL QUE SOIT le
// fournisseur choisi dans ETHEREUM_RPC_URL, BSC_RPC_URL, SOLANA_RPC_URL...
//
// Une erreur d'ethers v5 recopie l'adresse complete du noeud dans son
// message (url="..."), et ce message part dans le journal Railway via
// erreurPourJournal. Avant ce test, seules les adresses du type Alchemy /
// Infura (/v2/<cle>, /v3/<cle>) et les parametres nommes exactement
// key / apikey / api-key / token etaient masques : une adresse QuickNode,
// Ankr, Chainstack, GetBlock ou dRPC (cle dans le chemin ou parametre
// « dkey ») partait en clair dans les journaux.
//
// Sans dependance : ne charge que src/journal.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { masquerSecrets, erreurPourJournal } = require('../src/journal');

const FOURNISSEURS = [
  ['QuickNode', 'https://dark-red-sea.quiknode.pro/', '0123456789abcdef0123456789abcdef01234567', '/'],
  ['Ankr', 'https://rpc.ankr.com/eth/', 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789', ''],
  ['Chainstack', 'https://ethereum-mainnet.core.chainstack.com/', '9f8e7d6c5b4a39281706f5e4d3c2b1a0', ''],
  ['GetBlock', 'https://go.getblock.io/', '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d', '/'],
  ['dRPC', 'https://lb.drpc.org/ogrpc?network=ethereum&dkey=', 'AkSecretDrpc1234567890xyz', ''],
  ['WebSocket Alchemy', 'wss://eth-mainnet.g.alchemy.com/v2/', 'CleWsAlchemy0123456789abc', ''],
  ['Parametre x-api-key', 'https://rpc.exemple.io/?x-api-key=', 'CleEnParametre0123456789', '&network=1'],
];

for (const [nom, debut, cle, fin] of FOURNISSEURS) {
  test(`${nom} : la cle du noeud n'apparait pas dans le journal`, () => {
    const err = new Error(`missing response (requestBody="{}", requestMethod="POST", url="${debut}${cle}${fin}", code=SERVER_ERROR, version=web/5.7.1)`);
    err.code = 'SERVER_ERROR';
    const ligne = erreurPourJournal(err);
    assert.ok(!ligne.includes(cle), `cle visible : ${ligne}`);
    assert.match(ligne, /missing response/, 'le debut du message reste lisible');
    assert.match(ligne, /\[SERVER_ERROR\]/, 'le code reste lisible');
    const hote = new URL(debut + cle).host;
    assert.ok(ligne.includes(hote), `le nom du fournisseur (${hote}) reste lisible pour diagnostiquer : ${ligne}`);
  });
}

test('les adresses sans secret restent lisibles (diagnostic)', () => {
  const t = 'appel https://api.0x.org/swap/permit2/quote?chainId=1&sellToken=ETH a echoue (HTTP 429)';
  assert.equal(masquerSecrets(t), t);
  assert.equal(masquerSecrets('Blockstream HTTP 400 : bad-txns-inputs-missingorspent'), 'Blockstream HTTP 400 : bad-txns-inputs-missingorspent');
});

test('cle suivie d une virgule, d une parenthese ou d un point : masquee aussi', () => {
  const cle = 'abcdef0123456789abcdef0123456789';
  for (const suite of [', code=TIMEOUT', ') sans reponse', '. Reessaie', ']', '}', ':443', '|', '*']) {
    const t = masquerSecrets(`appel https://rpc.ankr.com/eth/${cle}${suite}`);
    assert.ok(!t.includes(cle), `cle visible : ${t}`);
    assert.ok(t.includes(`https://rpc.ankr.com/eth/***${suite}`), `la suite du message reste lisible : ${t}`);
  }
});

test('cas deja couverts toujours masques (Alchemy, Infura, Helius, identifiants)', () => {
  const t = masquerSecrets('url="https://base-mainnet.g.alchemy.com/v2/CleAlchemyFactice0123456789" https://mainnet.helius-rpc.com/?api-key=abc123def456&y=1 https://user:motdepasse@rpc.exemple/ https://mainnet.infura.io/v3/0123456789abcdef0123');
  for (const secret of ['CleAlchemyFactice0123456789', 'abc123def456', 'motdepasse', '0123456789abcdef0123']) {
    assert.ok(!t.includes(secret), `${secret} visible : ${t}`);
  }
  assert.match(t, /alchemy\.com\/v2\/\*\*\*/);
});

test('texte tres long ou bizarre : ne plante pas et reste borne', () => {
  const long = `https://x.io/${'a1'.repeat(50000)} ${'/'.repeat(50000)}`;
  const debut = Date.now();
  const t = masquerSecrets(long);
  assert.ok(Date.now() - debut < 1000, 'masquage rapide');
  assert.ok(t.length <= 500);
  assert.equal(masquerSecrets(undefined), '');
});
