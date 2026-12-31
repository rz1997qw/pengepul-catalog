import fs from "node:fs";
import path from "node:path";

const OUT_FILE = "docs/catalog.json";
const OVERRIDES_DIR = "overrides";

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

async function fetchOpenRouterFree() {
  const res = await fetch("https://openrouter.ai/api/v1/models");
  if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status}`);
  const payload = await res.json();
  const data = Array.isArray(payload.data) ? payload.data : [];

  return data
    .filter((m) => {
      const p = m.pricing;
      if (!p) return false;
      const prompt = Number(p.prompt);
      const completion = Number(p.completion);
      const reqFee = Number(p.request ?? 0);
      // Kecualikan dynamic router (-1) dan model rerank berbiaya per-request
      return prompt === 0 && completion === 0 && reqFee === 0;
    })
    .map((m) => ({
      id: m.id,
      name: m.name || m.id,
      context_length: m.context_length || 0,
      has_free_suffix: m.id.endsWith(":free"),
      note: m.id.endsWith(":free")
        ? "Gratis per token (batas 20 req/mnt; 50/hari atau 1.000/hari dgn kredit >=$10)"
        : "Harga token 0 (verifikasi apakah butuh saldo akun)",
      url: `https://openrouter.ai/${m.id}`,
      source: "openrouter-api",
    }))
    .slice(0, 60);
}

async function fetchPublicApisNoAuth() {
  const url =
    "https://raw.githubusercontent.com/public-apis/public-apis/master/README.md";
  const res = await fetch(url);
  if (!res.ok) throw new Error(`public-apis HTTP ${res.status}`);
  const md = await res.text();
  const lines = md.split(/\r?\n/);

  let currentCategory = "Umum";
  const results = [];

  for (const line of lines) {
    const catMatch = line.match(/^###\s+(.+)/);
    if (catMatch) {
      currentCategory = catMatch[1].trim();
      continue;
    }
    if (!line.startsWith("| [")) continue;
    const cols = line
      .split("|")
      .map((c) => c.trim())
      .filter(Boolean);
    if (cols.length < 4) continue;

    const linkMatch = cols[0].match(/^\[([^\]]+)\]\(([^)]+)\)/);
    if (!linkMatch) continue;

    const auth = cols[2].replace(/`/g, "").trim();
    const isNoAuth = auth.toLowerCase() === "no";
    if (!isNoAuth) continue;

    results.push({
      name: linkMatch[1],
      url: linkMatch[2],
      category: currentCategory,
      desc: cols[1],
      auth: "Tanpa Daftar (No Auth)",
      https: cols[3],
    });
  }

  return results.slice(0, 80);
}

async function main() {
  const errors = [];
  let openRouterFree = [];
  let publicApisNoAuth = [];

  try {
    openRouterFree = await fetchOpenRouterFree();
  } catch (err) {
    errors.push(`OpenRouter gagal: ${err.message}`);
  }

  try {
    publicApisNoAuth = await fetchPublicApisNoAuth();
  } catch (err) {
    errors.push(`public-apis gagal: ${err.message}`);
  }

  const prev = readJsonSafe(OUT_FILE, {});
  const curatedApisAndBots = readJsonSafe(
    path.join(OVERRIDES_DIR, "bots-and-api.json"),
    []
  );
  const curatedAiDirect = readJsonSafe(
    path.join(OVERRIDES_DIR, "ai-providers.json"),
    []
  );
  const curatedPromoRp1 = readJsonSafe(
    path.join(OVERRIDES_DIR, "promo-rp1.json"),
    []
  );
  const curatedHosting = readJsonSafe(
    path.join(OVERRIDES_DIR, "hosting.json"),
    []
  );

  const catalog = {
    schema_version: 2,
    updated_at: new Date().toISOString(),
    sync_warnings: errors,
    categories: {
      api_bot: {
        no_auth: publicApisNoAuth.length
          ? publicApisNoAuth
          : prev.categories?.api_bot?.no_auth || [],
        with_signup_and_bots: curatedApisAndBots,
      },
      ai_and_promo: {
        openrouter_free_live: openRouterFree.length
          ? openRouterFree
          : prev.categories?.ai_and_promo?.openrouter_free_live || [],
        direct_free_tiers: curatedAiDirect,
        promo_rp1_id: curatedPromoRp1,
      },
      hosting_cloud_vps: {
        providers: curatedHosting,
      },
    },
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(catalog, null, 2), "utf8");
  console.log(
    `Selesai: ${catalog.categories.api_bot.no_auth.length} API tanpa daftar, ${catalog.categories.ai_and_promo.openrouter_free_live.length} model OpenRouter gratis.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
