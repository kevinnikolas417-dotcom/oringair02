import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ClipboardList } from "lucide-react";
import { saveProduct, type Product, type Variant } from "@/lib/sheets.functions";
import { brl, parseNum, toast } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

type Scope = "selected" | "category" | "all";
type PriceMode = "keep" | "pct" | "fixed" | "profit";
type CostMode = "keep" | "pct" | "fixed";
type StockMode = "keep" | "available" | "unavailable" | "exact";
type FeaturedMode = "keep" | "yes" | "no";

function round2(n: number): number {
  return Math.max(0, Math.round(n * 100) / 100);
}

function calcNextValue(current: number, mode: "keep" | "pct" | "fixed", rawAmount: string): number {
  if (mode === "keep") return current;
  const delta = Number(rawAmount.replace(",", ".").trim());
  if (!Number.isFinite(delta)) return current;
  if (mode === "pct") return round2(current * (1 + delta / 100));
  return round2(current + delta);
}

export function BulkEditDialog({
  open,
  onClose,
  products,
  selectedRows,
  onDone,
  onOpenSupplierUpdate,
}: {
  open: boolean;
  onClose: () => void;
  products: Product[];
  selectedRows: Set<number>;
  onDone: () => void;
  onOpenSupplierUpdate: () => void;
}) {
  const save = useServerFn(saveProduct);
  const categories = useMemo(
    () => [...new Set(products.map((p) => p.categoriaPai).filter(Boolean))].sort(),
    [products],
  );

  const [scope, setScope] = useState<Scope>(() => (selectedRows.size > 0 ? "selected" : "all"));
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [costMode, setCostMode] = useState<CostMode>("keep");
  const [costAmount, setCostAmount] = useState("");
  const [priceMode, setPriceMode] = useState<PriceMode>("keep");
  const [priceAmount, setPriceAmount] = useState("");
  const [imposto, setImposto] = useState("1,5");
  const [frete, setFrete] = useState("20");
  const [stockMode, setStockMode] = useState<StockMode>("keep");
  const [stockExact, setStockExact] = useState("1");
  const [newCategoriaPai, setNewCategoriaPai] = useState("");
  const [newCategoria, setNewCategoria] = useState("");
  const [featuredMode, setFeaturedMode] = useState<FeaturedMode>("keep");
  const [busy, setBusy] = useState(false);

  const effectiveScope: Scope = scope === "selected" && selectedRows.size === 0 ? "all" : scope;

  const targets = useMemo(() => {
    if (effectiveScope === "selected") return products.filter((p) => selectedRows.has(p.row));
    if (effectiveScope === "category") {
      return categoryFilter ? products.filter((p) => p.categoriaPai === categoryFilter) : [];
    }
    return products;
  }, [effectiveScope, products, selectedRows, categoryFilter]);

  const preview = useMemo(() => {
    const imp = parseNum(imposto);
    const fr = parseNum(frete);
    const profitTarget = parseNum(priceAmount);

    return targets.map((p) => {
      const nextCusto = calcNextValue(p.custo, costMode, costAmount);
      let nextVenda = p.venda;
      if (priceMode === "profit") {
        const total = nextCusto + nextCusto * (imp / 100) + fr;
        nextVenda = Math.ceil((total + profitTarget) / 10) * 10;
      } else {
        nextVenda = calcNextValue(p.venda, priceMode, priceAmount);
      }
      const nextLucro =
        costMode !== "keep" || priceMode !== "keep"
          ? round2(Math.max(0, nextVenda - (nextCusto + nextCusto * (imp / 100) + fr)))
          : p.lucro;
      const nextEstoque =
        stockMode === "available"
          ? Math.max(1, p.estoque)
          : stockMode === "unavailable"
            ? 0
            : stockMode === "exact"
              ? Math.max(0, Math.round(parseNum(stockExact)))
              : p.estoque;
      const nextCategoriaPai = newCategoriaPai.trim() || p.categoriaPai;
      const nextCategoria = newCategoria.trim() || p.categoria;
      const nextDestaque =
        featuredMode === "yes" ? true : featuredMode === "no" ? false : p.destaque;

      const nextVariants: Variant[] | undefined =
        p.variants.length > 0
          ? p.variants.map((v) => {
              const vc = calcNextValue(v.custo, costMode, costAmount);
              let vp = v.preco;
              if (priceMode === "profit") {
                const vt = vc + vc * (imp / 100) + fr;
                vp = Math.ceil((vt + profitTarget) / 10) * 10;
              } else {
                vp = calcNextValue(v.preco, priceMode, priceAmount);
              }
              const vl =
                costMode !== "keep" || priceMode !== "keep"
                  ? round2(Math.max(0, vp - (vc + vc * (imp / 100) + fr)))
                  : v.lucro;
              const vdisp =
                stockMode === "available"
                  ? true
                  : stockMode === "unavailable"
                    ? false
                    : stockMode === "exact"
                      ? nextEstoque > 0
                      : v.disponivel;
              return { ...v, custo: vc, preco: vp, lucro: vl, disponivel: vdisp };
            })
          : undefined;

      return {
        product: p,
        nextCusto,
        nextVenda,
        nextLucro,
        nextEstoque,
        nextCategoriaPai,
        nextCategoria,
        nextDestaque,
        nextVariants,
      };
    });
  }, [
    targets,
    costMode,
    costAmount,
    priceMode,
    priceAmount,
    imposto,
    frete,
    stockMode,
    stockExact,
    newCategoriaPai,
    newCategoria,
    featuredMode,
  ]);

  const hasChanges =
    costMode !== "keep" ||
    priceMode !== "keep" ||
    stockMode !== "keep" ||
    newCategoriaPai.trim() !== "" ||
    newCategoria.trim() !== "" ||
    featuredMode !== "keep";

  const reset = () => {
    setCostMode("keep");
    setCostAmount("");
    setPriceMode("keep");
    setPriceAmount("");
    setStockMode("keep");
    setStockExact("1");
    setNewCategoriaPai("");
    setNewCategoria("");
    setFeaturedMode("keep");
  };

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const apply = async () => {
    if (!preview.length) {
      toast("Nenhum produto selecionado para editar");
      return;
    }
    if (!hasChanges) {
      toast("Escolha ao menos uma alteração para aplicar");
      return;
    }
    setBusy(true);
    try {
      for (const item of preview) {
        const p = item.product;
        await save({
          data: {
            row: p.row,
            modelo: p.modelo,
            variacao: p.variacao,
            custo: item.nextCusto,
            venda: item.nextVenda,
            estoque: item.nextEstoque,
            foto: p.fotoRef,
            lucroTipo: costMode !== "keep" || priceMode !== "keep" ? "fixo" : p.lucroTipo,
            lucro: item.nextLucro,
            categoria: item.nextCategoria,
            categoriaPai: item.nextCategoriaPai,
            destaque: item.nextDestaque,
            ...(item.nextVariants ? { variants: item.nextVariants } : {}),
          },
        });
      }
      toast(`${preview.length} ${preview.length === 1 ? "produto atualizado" : "produtos atualizados"} com sucesso!`);
      reset();
      onDone();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Erro ao salvar alterações em massa");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent aria-describedby={undefined} className="max-h-[92dvh] max-w-[960px] overflow-y-auto rounded-2xl border-0 bg-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
          <DialogTitle className="text-xl">Editar produtos em massa</DialogTitle>
          <Button
            type="button"
            variant="secondary"
            className="h-9 rounded-xl px-3 text-xs"
            onClick={() => {
              close();
              onOpenSupplierUpdate();
            }}
          >
            <ClipboardList className="size-4" />
            <span>Atualizar preços por lista do fornecedor</span>
          </Button>
        </div>

        <div className="grid gap-4">
          <div className="grid gap-3 rounded-xl bg-ground/60 p-3 sm:grid-cols-2">
            <label>
              <span className="label-mono">Quais produtos editar</span>
              <select
                className="field"
                value={effectiveScope}
                onChange={(e) => setScope(e.target.value as Scope)}
                disabled={busy}
              >
                {selectedRows.size > 0 && (
                  <option value="selected">Apenas marcados no catálogo ({selectedRows.size})</option>
                )}
                <option value="all">Todos os produtos ({products.length})</option>
                <option value="category">Por categoria pai</option>
              </select>
            </label>
            {effectiveScope === "category" && (
              <label>
                <span className="label-mono">Categoria pai</span>
                <select
                  className="field"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  disabled={busy}
                >
                  <option value="">Selecione uma categoria…</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2 rounded-xl bg-ground/40 p-3">
              <label>
                <span className="label-mono">Preço de venda</span>
                <select className="field" value={priceMode} onChange={(e) => setPriceMode(e.target.value as PriceMode)} disabled={busy}>
                  <option value="keep">Não alterar</option>
                  <option value="pct">Ajustar por % (ex.: 5 ou -10)</option>
                  <option value="fixed">Ajustar por R$ (ex.: 100 ou -50)</option>
                  <option value="profit">Recalcular com lucro mínimo (R$)</option>
                </select>
              </label>
              {priceMode !== "keep" && (
                <label>
                  <span className="label-mono">
                    {priceMode === "pct" ? "Percentual (%)" : priceMode === "fixed" ? "Valor (R$)" : "Lucro mínimo (R$)"}
                  </span>
                  <input
                    className="field"
                    inputMode="decimal"
                    placeholder={priceMode === "pct" ? "Ex.: 5 ou -5" : priceMode === "fixed" ? "Ex.: 100 ou -50" : "Ex.: 500"}
                    value={priceAmount}
                    onChange={(e) => setPriceAmount(e.target.value)}
                    disabled={busy}
                  />
                </label>
              )}
              {priceMode === "profit" && (
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    <span className="label-mono">Imposto (%)</span>
                    <input className="field" inputMode="decimal" value={imposto} onChange={(e) => setImposto(e.target.value)} disabled={busy} />
                  </label>
                  <label>
                    <span className="label-mono">Frete (R$)</span>
                    <input className="field" inputMode="decimal" value={frete} onChange={(e) => setFrete(e.target.value)} disabled={busy} />
                  </label>
                </div>
              )}
            </div>

            <div className="grid gap-2 rounded-xl bg-ground/40 p-3">
              <label>
                <span className="label-mono">Custo</span>
                <select className="field" value={costMode} onChange={(e) => setCostMode(e.target.value as CostMode)} disabled={busy}>
                  <option value="keep">Não alterar</option>
                  <option value="pct">Ajustar por % (ex.: 5 ou -5)</option>
                  <option value="fixed">Ajustar por R$ (ex.: 100 ou -50)</option>
                </select>
              </label>
              {costMode !== "keep" && (
                <label>
                  <span className="label-mono">{costMode === "pct" ? "Percentual (%)" : "Valor (R$)"}</span>
                  <input
                    className="field"
                    inputMode="decimal"
                    placeholder={costMode === "pct" ? "Ex.: 5 ou -5" : "Ex.: 100 ou -50"}
                    value={costAmount}
                    onChange={(e) => setCostAmount(e.target.value)}
                    disabled={busy}
                  />
                </label>
              )}
              <label>
                <span className="label-mono">Estoque / Disponibilidade</span>
                <select className="field" value={stockMode} onChange={(e) => setStockMode(e.target.value as StockMode)} disabled={busy}>
                  <option value="keep">Não alterar</option>
                  <option value="available">Marcar como Disponível</option>
                  <option value="unavailable">Marcar como Indisponível (estoque 0)</option>
                  <option value="exact">Definir quantidade exata</option>
                </select>
              </label>
              {stockMode === "exact" && (
                <label>
                  <span className="label-mono">Quantidade em estoque</span>
                  <input className="field" inputMode="numeric" value={stockExact} onChange={(e) => setStockExact(e.target.value)} disabled={busy} />
                </label>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              <span className="label-mono">Nova categoria pai (opcional)</span>
              <input className="field" placeholder="Deixe vazio para manter" value={newCategoriaPai} onChange={(e) => setNewCategoriaPai(e.target.value)} disabled={busy} />
            </label>
            <label>
              <span className="label-mono">Nova subcategoria (opcional)</span>
              <input className="field" placeholder="Deixe vazio para manter" value={newCategoria} onChange={(e) => setNewCategoria(e.target.value)} disabled={busy} />
            </label>
            <label>
              <span className="label-mono">Destaque na vitrine</span>
              <select className="field" value={featuredMode} onChange={(e) => setFeaturedMode(e.target.value as FeaturedMode)} disabled={busy}>
                <option value="keep">Não alterar</option>
                <option value="yes">Marcar como destaque ★</option>
                <option value="no">Remover destaque</option>
              </select>
            </label>
          </div>

          {preview.length > 0 && (
            <div className="grid gap-2">
              <p className="text-xs text-dim">
                Prévia das alterações ({preview.length} {preview.length === 1 ? "produto" : "produtos"}{preview.length > 30 ? " — exibindo os 30 primeiros" : ""}):
              </p>
              <div className="max-h-56 overflow-auto rounded-xl bg-ground/50">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-panel2 text-dim">
                    <tr>
                      <th className="p-2">Produto</th>
                      <th className="p-2">Custo</th>
                      <th className="p-2">Venda</th>
                      <th className="p-2">Estoque</th>
                      <th className="p-2">Categoria</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.slice(0, 30).map((it) => (
                      <tr key={it.product.row} className="border-t border-line/50">
                        <td className="p-2 font-medium">{it.product.modelo}</td>
                        <td className="p-2 tabular-nums">
                          {it.nextCusto !== it.product.custo ? (
                            <span><s className="text-dim">{brl(it.product.custo)}</s> → <strong className="text-acid">{brl(it.nextCusto)}</strong></span>
                          ) : brl(it.product.custo)}
                        </td>
                        <td className="p-2 tabular-nums">
                          {it.nextVenda !== it.product.venda ? (
                            <span><s className="text-dim">{brl(it.product.venda)}</s> → <strong className="text-success">{brl(it.nextVenda)}</strong></span>
                          ) : brl(it.product.venda)}
                        </td>
                        <td className="p-2 tabular-nums">
                          {it.nextEstoque !== it.product.estoque ? (
                            <span><s className="text-dim">{it.product.estoque}</s> → <strong>{it.nextEstoque}</strong></span>
                          ) : it.product.estoque}
                        </td>
                        <td className="p-2 text-dim">
                          {[it.nextCategoriaPai, it.nextCategoria].filter(Boolean).join(" › ") || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={close} disabled={busy} className="h-11 rounded-xl">Cancelar</Button>
            <Button onClick={apply} disabled={busy || !preview.length || !hasChanges} className="h-11 rounded-xl">
              {busy ? "Salvando…" : `Aplicar em ${preview.length} ${preview.length === 1 ? "produto" : "produtos"}`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
