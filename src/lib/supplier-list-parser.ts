import type { ParsedItem } from "./import.functions";

const IGNORE_LINE =
  /\b(bom dia|boa tarde|boa noite|ol[aá]|tabela|atualizada|lista do dia|whatsapp|contato|telefone|fone|entrega|motoboy|envio|sedex|retirada|pagamento|pix|parcela|garantia|nota fiscal|atacado|varejo|consulte|sujeito|disponibilidade|horario|hor[aá]rio|endereco|endere[cç]o|cnpj|instagram|@)\b/i;

const PHONE_ONLY = /^[\s\d()+\-./]+$/;
const PRICE_RE = /(?:r\$\s*)(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i;
const EMOJI_START = /^[\p{Extended_Pictographic}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\uFE0F\u200D]+\s*/u;

const PRODUCT_HINT =
  /\b(iphone|ipad|macbook|imac|mac\s*mini|apple\s*watch|watch|airpods|pencil|magic\s*(?:mouse|keyboard|trackpad)|airtag|homepod|samsung|galaxy|xiaomi|redmi|poco|motorola|moto\s*g|jbl|playstation|ps5|xbox|nintendo|switch|garmin|dyson|cabo|fonte|carregador|capa|pel[ií]cula|magsafe|adaptador|power\s*bank|fone|caixa\s*de\s*som|earpods|\d{2,4}\s*(?:gb|tb|mm))\b/i;

const COLOR_ONLY =
  /^(?:titanio\s+|tit[aâ]nio\s+|titanium\s+)?(preto|preta|black|branco|branca|white|azul|blue|laranja|orange|rosa|pink|roxo|roxa|purple|lilas|lil[aá]s|verde|green|vermelho|vermelha|red|amarelo|amarela|yellow|dourado|dourada|gold|prata|silver|cinza|gray|grey|grafite|graphite|deserto|desert|natural|estelar|starlight|meia[\s-]*noite|midnight|ultramarino|ultramarine|lavanda|lavender|sage|teal|coral|ouro|rose|champagne|bronze|chumbo|bege|creme|marinho|celeste|profundo|cosmico|c[oó]smico)(?:\s+(?:espacial|profundo|c[oó]smico|claro|escuro|fosco|natural|deserto|titanio|tit[aâ]nio|titanium|gold|blue|black|white|gray|grey))?$/i;

function parseBrlPrice(raw: string): number {
  const cleaned = raw.replace(/\./g, "").replace(",", ".");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function cleanLine(raw: string): string {
  return raw
    .replace(/[*_~`]/g, "")
    .replace(/💰|🔥|✅|✨|⬇️|👇|🚨|⚡|📌|👉/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripLeadingEmoji(line: string): string {
  return line.replace(EMOJI_START, "").replace(/^[-•▪▫▸►]+\s*/, "").trim();
}

function stripParentheticalWarranty(text: string): string {
  return text.replace(/\([^)]*(?:garantia|lacrado|anatel|dias|meses|ano)[^)]*\)/gi, "").replace(/\s+/g, " ").trim();
}

function normalizeModelName(name: string): string {
  let out = stripParentheticalWarranty(name)
    .replace(/[-–—:|/]+$/, "")
    .trim();
  // Prefix bare iPhone generations like "17 Pro Max 512GB" -> "iPhone 17 Pro Max 512GB"
  if (/^(?:1[1-9]|20)\s*(?:pro|max|plus|mini|air|e\b|\d{2,4}\s*(?:gb|tb))/i.test(out) && !/^iphone\b/i.test(out)) {
    out = `iPhone ${out}`;
  }
  return out;
}

function inferCategories(
  nome: string,
  sectionHint: string,
  existingCats: string[],
  existingSubs: string[],
): { categoria: string; subcategoria: string } {
  const lower = `${nome} ${sectionHint}`.toLowerCase();
  const findExisting = (pool: string[], candidates: string[], fallback: string) => {
    for (const c of candidates) {
      const hit = pool.find((e) => e.toLowerCase() === c.toLowerCase());
      if (hit) return hit;
    }
    return fallback;
  };

  if (/\b(cabo|fonte|carregador|capa|pel[ií]cula|magsafe|adaptador|airtag|pencil|magic\s*(?:mouse|keyboard|trackpad)|power\s*bank)\b/i.test(lower) || /acess[oó]rios/i.test(sectionHint)) {
    const categoria = findExisting(existingCats, ["Acessórios", "Acessorios"], "Acessórios");
    let sub = "Acessórios";
    if (/cabo|fonte|carregador|adaptador|magsafe/i.test(lower)) sub = "Cabos e fontes";
    else if (/pencil/i.test(lower)) sub = "Apple Pencil";
    else if (/airtag/i.test(lower)) sub = "AirTag";
    else if (/magic/i.test(lower)) sub = "Teclados e mouses";
    return { categoria, subcategoria: findExisting(existingSubs, [sub], sub) };
  }

  const iphoneMatch = /\biphone\s*(1[1-9]|20|se)\b/i.exec(lower);
  if (iphoneMatch) {
    const categoria = findExisting(existingCats, ["Celulares", "Smartphones", "iPhones"], "Celulares");
    const sub = `iPhone ${iphoneMatch[1]!.toUpperCase()}`;
    return { categoria, subcategoria: findExisting(existingSubs, [sub], sub) };
  }

  if (/\b(samsung|galaxy|xiaomi|redmi|poco|motorola)\b/i.test(lower)) {
    const categoria = findExisting(existingCats, ["Celulares", "Smartphones"], "Celulares");
    const sub = /samsung|galaxy/i.test(lower) ? "Samsung" : /xiaomi|redmi|poco/i.test(lower) ? "Xiaomi" : "Motorola";
    return { categoria, subcategoria: findExisting(existingSubs, [sub], sub) };
  }

  if (/\b(apple\s*watch|watch|garmin)\b/i.test(lower)) {
    const categoria = findExisting(existingCats, ["Relógios", "Relogios", "Smartwatches"], "Relógios");
    const sub = /ultra/i.test(lower)
      ? "Apple Watch Ultra"
      : /\bse\b/i.test(lower)
        ? "Apple Watch SE"
        : /garmin/i.test(lower)
          ? "Garmin"
          : "Apple Watch";
    return { categoria, subcategoria: findExisting(existingSubs, [sub], sub) };
  }

  if (/\b(macbook|imac|mac\s*mini|notebook)\b/i.test(lower)) {
    const categoria = findExisting(existingCats, ["Notebooks e Mac", "Notebooks", "Mac"], "Notebooks e Mac");
    const sub = /macbook\s*pro/i.test(lower)
      ? "MacBook Pro"
      : /macbook\s*air/i.test(lower)
        ? "MacBook Air"
        : /macbook\s*neo/i.test(lower)
          ? "MacBook Neo"
          : "MacBook";
    return { categoria, subcategoria: findExisting(existingSubs, [sub], sub) };
  }

  if (/\b(ipad|tablet)\b/i.test(lower)) {
    const categoria = findExisting(existingCats, ["Tablets", "iPads"], "Tablets");
    const sub = /pro/i.test(lower) ? "iPad Pro" : /air/i.test(lower) ? "iPad Air" : /mini/i.test(lower) ? "iPad Mini" : "iPad";
    return { categoria, subcategoria: findExisting(existingSubs, [sub], sub) };
  }

  if (/\b(airpods|earpods|jbl|fone|headphone|homepod)\b/i.test(lower)) {
    const categoria = findExisting(existingCats, ["Áudio", "Audio"], "Áudio");
    const sub = /airpods/i.test(lower) ? "AirPods" : /jbl/i.test(lower) ? "JBL" : "Fones e caixas";
    return { categoria, subcategoria: findExisting(existingSubs, [sub], sub) };
  }

  if (/\b(playstation|ps5|xbox|nintendo|switch)\b/i.test(lower)) {
    const categoria = findExisting(existingCats, ["Games", "Consoles"], "Games");
    return { categoria, subcategoria: findExisting(existingSubs, ["Consoles"], "Consoles") };
  }

  return {
    categoria: findExisting(existingCats, ["Outros", "Eletrônicos"], "Outros"),
    subcategoria: "",
  };
}

function isColorLine(text: string): boolean {
  const parts = text.split(/\s*[,/|]\s*|\s+e\s+/i).map((s) => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > 6) return false;
  return parts.every((p) => COLOR_ONLY.test(p));
}

export function parseSupplierListLocally(
  texto: string,
  existingCats: string[] = [],
  existingSubs: string[] = [],
): ParsedItem[] {
  const lines = texto.split(/\r?\n/);
  const items: ParsedItem[] = [];

  let currentModel = "";
  let pendingColors: string[] = [];
  let sectionHint = "";

  const pushItem = (nome: string, cores: string[], custo: number, incerto = false) => {
    const cleanNome = normalizeModelName(nome);
    if (!cleanNome || custo <= 0) return;
    const { categoria, subcategoria } = inferCategories(cleanNome, sectionHint, existingCats, existingSubs);
    items.push({
      nome: cleanNome,
      cores: cores.join(", "),
      custo,
      categoria,
      subcategoria,
      incerto,
    });
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const startsWithEmoji = EMOJI_START.test(trimmed);
    const cleaned = cleanLine(trimmed);
    if (!cleaned || PHONE_ONLY.test(cleaned)) continue;

    // Detect section headings like "ACESSÓRIOS" or "IPHONES LACRADOS"
    const noEmoji = stripLeadingEmoji(cleaned);
    if (/^(?:acess[oó]rios|celulares|iphones|rel[oó]gios|apple\s*watch|notebooks|macbooks|tablets|ipads|[aá]udio|games)$/i.test(noEmoji)) {
      sectionHint = noEmoji;
      currentModel = "";
      pendingColors = [];
      continue;
    }

    const priceMatch = PRICE_RE.exec(cleaned);
    const price = priceMatch ? parseBrlPrice(priceMatch[1]!) : 0;

    if (price > 0) {
      const beforePrice = stripLeadingEmoji(cleaned.slice(0, priceMatch!.index).replace(/[-–—:|]+$/, "").trim());
      if (beforePrice) {
        if (isColorLine(beforePrice) && currentModel) {
          pendingColors.push(...beforePrice.split(/\s*[,/|]\s*|\s+e\s+/i).map((s) => s.trim()).filter(Boolean));
          pushItem(currentModel, pendingColors, price, false);
          pendingColors = [];
        } else {
          // Single-line product + price (e.g. "iPhone 16 128GB Preto - R$ 4.500" or "Cabo USB-C R$ 90")
          pushItem(beforePrice, [], price, false);
          currentModel = "";
          pendingColors = [];
        }
      } else if (currentModel) {
        pushItem(currentModel, pendingColors, price, false);
        pendingColors = [];
      }
      continue;
    }

    if (IGNORE_LINE.test(noEmoji) && !PRODUCT_HINT.test(noEmoji)) continue;

    // Color line under an active model
    if (currentModel && !startsWithEmoji && isColorLine(noEmoji)) {
      pendingColors.push(...noEmoji.split(/\s*[,/|]\s*|\s+e\s+/i).map((s) => s.trim()).filter(Boolean));
      continue;
    }

    // New product model header
    if (startsWithEmoji || PRODUCT_HINT.test(noEmoji)) {
      currentModel = noEmoji;
      pendingColors = [];
      continue;
    }

    // Short plain line under an active model is likely a color/variation name
    if (currentModel && noEmoji.length <= 32 && !/\d{4,}/.test(noEmoji)) {
      pendingColors.push(noEmoji);
    }
  }

  return items;
}
