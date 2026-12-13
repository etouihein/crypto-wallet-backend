'use strict';

// Cle des limites anti-abus (13/12/2026, test/limites.ipv6.test.js).
//
// express-rate-limit 7 compte par adresse IP exacte. En IPv6, un abonne recoit
// un bloc entier (/64, souvent /56) et peut changer d'adresse a chaque requete :
// il n'etait jamais limite. Une adresse IPv6 compte donc pour son bloc /56
// (la regle par defaut d'express-rate-limit 8). IPv4 (et IPv4 ecrite en IPv6,
// ::ffff:a.b.c.d) : adresse exacte, comme avant.

const ipaddr = require('ipaddr.js');

function cleClient(req) {
  const brute = String((req && (req.ip || (req.socket && req.socket.remoteAddress))) || '');
  try {
    let a = ipaddr.parse(brute);
    if (a.kind() === 'ipv6' && a.isIPv4MappedAddress()) a = a.toIPv4Address();
    if (a.kind() === 'ipv4') return a.toString();
    const p = a.parts;
    return `${p[0].toString(16)}:${p[1].toString(16)}:${p[2].toString(16)}:${(p[3] & 0xff00).toString(16)}::/56`;
  } catch {
    return brute;
  }
}

module.exports = { cleClient };
