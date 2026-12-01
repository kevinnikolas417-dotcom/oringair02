#!/usr/bin/env node
/**
 * Script local de migração de dados e imagens do banco antigo para o novo Supabase.
 * Não salva senhas nem chaves em disco. Execute com:
 *   node scripts/migrate-from-old-db.mjs
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { createClient } from "@supabase/supabase-js";

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function isNewSupabaseApiKey(value) {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

function makeSupabaseClient(url, key, extraHeaders = {}) {
  const customFetch = (reqInput, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && reqInput instanceof Request ? reqInput.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => headers.set(k, v));
    }
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (!headers.has(k)) headers.set(k, v);
    }
    if (isNewSupabaseApiKey(key) && headers.get("Authorization") === `Bearer ${key}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", key);
    return fetch(reqInput, { ...init, headers });
  };

  return createClient(url, key, {
    global: { fetch: customFetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function guessContentType(filePath, fallback) {
  if (fallback && fallback !== "application/octet-stream") return fallback;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

async function ask(rl, label, defaultVal = "") {
  const suffix = defaultVal ? ` [${defaultVal}]` : "";
  const ans = (await rl.question(`${label}${suffix}: `)).trim();
  return ans || defaultVal;
}

async function main() {
  const localEnv = loadLocalEnv();
  const rl = readline.createInterface({ input, output });

  console.log("\n=== Migração de Produtos e Imagens para o Novo Supabase ===\n");

  try {
    const oldUrl = await ask(rl, "URL do banco ANTIGO", localEnv.VITE_SUPABASE_URL || localEnv.SUPABASE_URL || "");
    const oldKey = await ask(rl, "Chave pública (anon/publishable) do banco ANTIGO", localEnv.VITE_SUPABASE_PUBLISHABLE_KEY || localEnv.SUPABASE_PUBLISHABLE_KEY || "");
    const oldEmail = await ask(rl, "E-mail admin do site ANTIGO", "kevinnikolas417@gmail.com");
    const oldPassword = await ask(rl, "Senha admin do site ANTIGO");

    console.log("");
    const newUrl = await ask(rl, "URL do banco NOVO (supabase-celeste-village)", "https://szifpaviezqvfxthouoa.supabase.co");
    const newServiceKey = await ask(rl, "SUPABASE_SERVICE_ROLE_KEY do banco NOVO");

    rl.close();

    if (!oldUrl || !oldKey || !oldEmail || !oldPassword || !newUrl || !newServiceKey) {
      console.error("\nErro: todos os campos são obrigatórios.");
      process.exit(1);
    }

    console.log("\n1) Fazendo login como admin no banco antigo...");
    const oldClient = makeSupabaseClient(oldUrl, oldKey);
    const { data: authData, error: authErr } = await oldClient.auth.signInWithPassword({
      email: oldEmail,
      password: oldPassword,
    });
    if (authErr || !authData.session) {
      console.error("Falha no login no banco antigo:", authErr?.message || "Sessão inválida");
      process.exit(1);
    }

    // Authenticated client with user's JWT for RLS-protected reads and storage downloads
    const oldAdmin = makeSupabaseClient(oldUrl, oldKey, {
      Authorization: `Bearer ${authData.session.access_token}`,
    });
    const newAdmin = makeSupabaseClient(newUrl, newServiceKey);

    console.log("2) Lendo dados do banco antigo...");
    const [prodRes, varRes, minRes, catRes, imgLibRes, banRes] = await Promise.all([
      oldAdmin.from("products").select("*").order("row"),
      oldAdmin.from("product_variants").select("*").order("product_id").order("ordem"),
      oldAdmin.from("product_min_prices").select("*"),
      oldAdmin.from("category_order").select("*").order("posicao"),
      oldAdmin.from("image_library").select("*"),
      oldAdmin.from("banners").select("*").is("vendedor_id", null).order("ordem"),
    ]);

    if (prodRes.error) throw new Error(`Erro lendo products: ${prodRes.error.message}`);
    const products = prodRes.data ?? [];
    const variants = varRes.error ? [] : (varRes.data ?? []);
    const minPrices = minRes.error ? [] : (minRes.data ?? []);
    const categories = catRes.error ? [] : (catRes.data ?? []);
    const imageLibrary = imgLibRes.error ? [] : (imgLibRes.data ?? []);
    const banners = banRes.error ? [] : (banRes.data ?? []);

    console.log(
      `   Encontrados: ${products.length} produtos, ${variants.length} variantes, ${minPrices.length} preços mínimos, ${categories.length} categorias, ${imageLibrary.length} fotos na biblioteca, ${banners.length} banners padrão.`,
    );

    // Collect all unique storage paths ("sb:<path>")
    const sbPaths = new Set();
    const collect = (val) => {
      if (typeof val === "string" && val.startsWith("sb:") && val.length > 3) {
        sbPaths.add(val.slice(3));
      }
    };
    for (const p of products) collect(p.foto);
    for (const v of variants) collect(v.imagem_url);
    for (const l of imageLibrary) collect(l.foto);
    for (const b of banners) collect(b.imagem_url);

    const pathList = [...sbPaths];
    console.log(`\n3) Transferindo ${pathList.length} imagens do Storage (product-photos)...`);
    await newAdmin.storage.createBucket("product-photos", { public: false }).catch(() => {});

    let okImgs = 0;
    let failImgs = 0;
    const CONCURRENCY = 4;
    for (let i = 0; i < pathList.length; i += CONCURRENCY) {
      const batch = pathList.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async (filePath) => {
          try {
            const { data: blob, error: dlErr } = await oldAdmin.storage
              .from("product-photos")
              .download(filePath);
            if (dlErr || !blob) {
              failImgs++;
              console.warn(`   [AVISO] Não foi possível baixar ${filePath}: ${dlErr?.message ?? "vazio"}`);
              return;
            }
            const buf = Buffer.from(await blob.arrayBuffer());
            const contentType = guessContentType(filePath, blob.type);
            const { error: upErr } = await newAdmin.storage
              .from("product-photos")
              .upload(filePath, buf, { contentType, upsert: true, cacheControl: "31536000" });
            if (upErr) {
              failImgs++;
              console.warn(`   [AVISO] Erro ao enviar ${filePath}: ${upErr.message}`);
              return;
            }
            okImgs++;
          } catch (e) {
            failImgs++;
            console.warn(`   [AVISO] Erro em ${filePath}:`, e instanceof Error ? e.message : e);
          }
        }),
      );
      process.stdout.write(`   Progresso imagens: ${Math.min(i + CONCURRENCY, pathList.length)}/${pathList.length} (${okImgs} OK, ${failImgs} falhas)\r`);
    }
    console.log(`\n   Imagens concluídas: ${okImgs} enviadas, ${failImgs} falhas.`);

    console.log("\n4) Gravando registros no novo banco...");

    if (products.length) {
      const cleanProducts = products.map((p) => ({
        row: p.row,
        modelo: p.modelo ?? "",
        variacao: p.variacao ?? "",
        custo: p.custo ?? 0,
        venda: p.venda ?? 0,
        estoque: p.estoque ?? 0,
        foto: p.foto ?? "",
        lucro_tipo: p.lucro_tipo ?? "fixo",
        lucro: p.lucro ?? 0,
        categoria: p.categoria ?? "",
        categoria_pai: p.categoria_pai ?? "",
        destaque: !!p.destaque,
        created_at: p.created_at ?? new Date().toISOString(),
        updated_at: p.updated_at ?? new Date().toISOString(),
      }));
      const { error } = await newAdmin.from("products").upsert(cleanProducts, { onConflict: "row" });
      if (error) throw new Error(`Erro gravando products: ${error.message}`);
      console.log(`   ✔ ${cleanProducts.length} produtos importados.`);
    }

    if (variants.length) {
      const productIds = [...new Set(variants.map((v) => v.product_id))];
      await newAdmin.from("product_variants").delete().in("product_id", productIds);
      const cleanVariants = variants.map((v) => ({
        product_id: v.product_id,
        cor: v.cor ?? "Única",
        cor_hex: v.cor_hex ?? "#d1d5db",
        custo: v.custo ?? 0,
        lucro: v.lucro ?? 0,
        preco_venda: v.preco_venda ?? 0,
        imagem_url: v.imagem_url ?? null,
        disponivel: v.disponivel ?? true,
        ordem: v.ordem ?? 0,
      }));
      const { error } = await newAdmin.from("product_variants").insert(cleanVariants);
      if (error) console.warn(`   [AVISO] product_variants: ${error.message}`);
      else console.log(`   ✔ ${cleanVariants.length} variantes importadas.`);
    }

    if (minPrices.length) {
      const { error } = await newAdmin.from("product_min_prices").upsert(minPrices, { onConflict: "product_row" });
      if (error) console.warn(`   [AVISO] product_min_prices: ${error.message}`);
      else console.log(`   ✔ ${minPrices.length} preços mínimos importados.`);
    }

    if (categories.length) {
      const cleanCats = categories.map((c) => ({ tipo: c.tipo, nome: c.nome, posicao: c.posicao ?? 0 }));
      const { error } = await newAdmin.from("category_order").upsert(cleanCats, { onConflict: "tipo,nome" });
      if (error) console.warn(`   [AVISO] category_order: ${error.message}`);
      else console.log(`   ✔ ${cleanCats.length} ordens de categoria importadas.`);
    }

    if (imageLibrary.length) {
      const { error } = await newAdmin.from("image_library").upsert(imageLibrary, { onConflict: "key" });
      if (error) console.warn(`   [AVISO] image_library: ${error.message}`);
      else console.log(`   ✔ ${imageLibrary.length} itens da biblioteca de imagens importados.`);
    }

    if (banners.length) {
      const cleanBanners = banners.map((b) => ({
        id: b.id,
        vendedor_id: null,
        imagem_url: b.imagem_url ?? "",
        titulo: b.titulo ?? "",
        subtitulo: b.subtitulo ?? "",
        link_tipo: b.link_tipo ?? "nenhum",
        link_valor: b.link_valor ?? "",
        ordem: b.ordem ?? 0,
        ativo: b.ativo ?? true,
        inicio: b.inicio ?? null,
        fim: b.fim ?? null,
      }));
      const { error } = await newAdmin.from("banners").upsert(cleanBanners, { onConflict: "id" });
      if (error) console.warn(`   [AVISO] banners: ${error.message}`);
      else console.log(`   ✔ ${cleanBanners.length} banners padrão importados.`);
    }

    console.log("\n=== Migração concluída com sucesso! ===");
    console.log("\nPasso final (execute no SQL Editor do novo Supabase para ajustar a sequência de IDs e memória de reconhecimento):\n");
    console.log(`SELECT setval('public.products_row_seq', COALESCE((SELECT MAX("row") FROM public.products), 1) + 1, false);`);
    console.log(`INSERT INTO public.product_aliases (product_row, alias_key, raw_nome, raw_cores)`);
    console.log(`SELECT p."row", public.normalize_product_text(concat_ws(' ', p.modelo, NULLIF(trim(p.variacao), ''))), p.modelo, p.variacao`);
    console.log(`FROM public.products p`);
    console.log(`WHERE public.normalize_product_text(concat_ws(' ', p.modelo, NULLIF(trim(p.variacao), ''))) <> ''`);
    console.log(`ON CONFLICT (alias_key) DO NOTHING;\n`);
  } catch (err) {
    rl.close();
    console.error("\nErro durante a migração:", err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

main();
