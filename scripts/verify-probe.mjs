import { probeDomain } from '../src/server/probe';

const targets = process.argv.slice(2);
const domains = targets.length > 0 ? targets : ['cloudflare.com', 'github.com', 'google.com'];

console.log(`Node ${process.version} | OpenSSL ${process.versions.openssl}`);
console.log('Running live TLS 1.3 Post-Quantum probe verification...\n');

for (const domain of domains) {
  const res = await probeDomain(domain, { forceRefresh: true });
  if (!res.ok) {
    console.error(`[FAIL] ${domain}: (${res.code}) ${res.error}`);
    process.exitCode = 1;
    continue;
  }

  const leaf = res.chain[0];
  console.log(
    JSON.stringify(
      {
        domain: res.domain,
        resolvedIp: res.resolvedIp,
        grade: res.verdict.grade,
        score: res.verdict.score,
        archetype: res.verdict.archetype,
        protocol: res.protocol,
        keyExchange: res.keyExchange.name,
        isPostQuantum: res.keyExchange.isPostQuantum,
        cipher: res.cipher.standardName,
        alpn: res.alpn,
        authorized: res.authorized,
        latencyMs: res.latencyMs,
        leafCert: leaf
          ? {
              subjectCN: leaf.subjectCN,
              issuer: leaf.issuerO || leaf.issuerCN,
              publicKey: leaf.publicKeyDetail,
              daysRemaining: leaf.daysRemaining,
              sanCount: leaf.sanCount,
            }
          : null,
        chainLength: res.chain.length,
      },
      null,
      2
    )
  );
  console.log('---');
}
