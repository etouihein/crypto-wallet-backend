'use strict';

// Actualites : les caracteres codes des flux (« &#8217; », « &eacute; »)
// s'affichent comme de vrais caracteres, et un code invalide ne casse rien.

const test = require('node:test');
const assert = require('node:assert/strict');
const helpers = require('./helpers/quoteRoutes');

helpers.prepareEnv();
const realFetch = global.fetch;
const article = (titre, lien, description) => `<item><title>${titre}</title><link>${lien}</link><pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate><description>${description}</description></item>`;
const RSS = `<rss><channel>${[
  article('<![CDATA[L&#8217;euro &amp; le march&eacute;]]>', 'https://www.coindesk.com/a?x=1&amp;y=2', '<![CDATA[<p>Hausse&nbsp;: &#x2018;record&rsquo;&hellip;</p>]]>'),
  article('Bitcoin&amp;#8217;s rally', 'https://www.coindesk.com/b', 'AT&amp;T &quot;ok&quot; &#39;oui&#39;'),
  article('Code abime &#99999999; &#1114112; &#xD800; &#0; &inconnu;', 'https://www.coindesk.com/c', 'texte'),
  article('Lien piege', '&#106;avascript:alert(1)', 'texte'),
].join('')}</channel></rss>`;
global.fetch = async (url, options) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, options);
  return u.includes('coindesk.com') ? new Response(RSS) : new Response('indisponible', { status: 503 });
};
const walletRoutes = require('../src/routes/wallet');

test('actualites : apostrophes, accents et guillemets codes s affichent normalement', async () => {
  await helpers.withServer(walletRoutes, async (base) => {
    const r = await realFetch(`${base}/wallet/news`, { headers: { 'x-api-key': 'test-app-key' } });
    const items = (await r.json()).items;
    const par = (fin) => items.find((i) => i.link.startsWith(`https://www.coindesk.com/${fin}`));
    assert.equal(par('a').title, 'L’euro & le marché');
    assert.equal(par('a').description, 'Hausse : ‘record’…');
    assert.equal(par('a').link, 'https://www.coindesk.com/a?x=1&y=2');
    assert.equal(par('b').title, 'Bitcoin’s rally', 'code deux fois par le flux');
    assert.equal(par('b').description, 'AT&T "ok" \'oui\'', 'comme avant');
    assert.equal(par('c').title, 'Code abime &#99999999; &#1114112; &#xD800; &#0; &inconnu;', 'code invalide laisse tel quel');
    assert.equal(items.length, 3, 'un lien javascript: code reste refuse');
  });
});
