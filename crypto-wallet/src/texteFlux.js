'use strict';

// Texte venant d'un flux d'actualites (RSS) : caracteres codes -> vrais
// caracteres. Avant le 16/12/2026, seuls &amp; &quot; &#39; &lt; et &gt;
// etaient reconnus : une apostrophe ou un accent code (« l&#8217;euro »,
// « march&eacute; ») s'affichait tel quel dans l'ecran Actus.
//
// Le resultat est du TEXTE, jamais du HTML : l'app l'affiche tel quel, et les
// liens passent ensuite par lienExterneSur.

const NOMS = {
  quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  ndash: '–', mdash: '—', hellip: '…', euro: '€', pound: '£', middot: '·', bull: '•',
  agrave: 'à', acirc: 'â', ccedil: 'ç', eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë',
  icirc: 'î', iuml: 'ï', ocirc: 'ô', oelig: 'œ', ugrave: 'ù', ucirc: 'û', uuml: 'ü',
  Agrave: 'À', Ccedil: 'Ç', Eacute: 'É', Egrave: 'È', Ecirc: 'Ê',
};

function depuisNumero(tel, n) {
  // Hors Unicode, moitie de paire (surrogate) ou caractere de controle :
  // laisse tel quel, jamais d'exception (un article abime viderait le flux).
  if (!(n >= 32 && n <= 0x10ffff) || (n >= 127 && n < 160) || (n >= 0xd800 && n <= 0xdfff)) return tel;
  return n === 160 ? ' ' : String.fromCodePoint(n);
}

function decoderEntites(texte) {
  return String(texte == null ? '' : texte)
    // « &amp; » d'abord : beaucoup de flux codent deux fois (« &amp;#8217; »).
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]{1,6});/gi, (tel, hexa) => depuisNumero(tel, parseInt(hexa, 16)))
    .replace(/&#(\d{1,7});/g, (tel, nombre) => depuisNumero(tel, Number(nombre)))
    .replace(/&([a-z]{2,6});/gi, (tel, nom) => (Object.prototype.hasOwnProperty.call(NOMS, nom) ? NOMS[nom] : tel));
}

module.exports = { decoderEntites };
