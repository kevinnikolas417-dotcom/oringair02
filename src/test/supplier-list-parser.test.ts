import { describe, expect, it } from "vitest";
import { parseSupplierListLocally } from "@/lib/supplier-list-parser";

describe("parseSupplierListLocally", () => {
  it("extracts multi-color WhatsApp supplier lists with separate prices per color", () => {
    const msg = `
Bom dia! Tabela atualizada do dia
WhatsApp: (11) 99999-8888

📲 17 Pro Max 512gb E-sim
Laranja
💰*R$ 8.100*
Branco
Azul
💰*R$ 8.350,00*

⌚️ Apple Watch Ultra 2 49mm
Titânio Natural
*R$ 4.700*

ACESSÓRIOS
Cabo USB-C 2m Original (garantia 90 dias) - R$ 95
`;
    const items = parseSupplierListLocally(msg);
    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({
      nome: "iPhone 17 Pro Max 512gb E-sim",
      cores: "Laranja",
      custo: 8100,
      categoria: "Celulares",
      subcategoria: "iPhone 17",
    });
    expect(items[1]).toMatchObject({
      nome: "iPhone 17 Pro Max 512gb E-sim",
      cores: "Branco, Azul",
      custo: 8350,
      categoria: "Celulares",
      subcategoria: "iPhone 17",
    });
    expect(items[2]).toMatchObject({
      nome: "Apple Watch Ultra 2 49mm",
      cores: "Titânio Natural",
      custo: 4700,
      categoria: "Relógios",
      subcategoria: "Apple Watch Ultra",
    });
    expect(items[3]).toMatchObject({
      nome: "Cabo USB-C 2m Original",
      cores: "",
      custo: 95,
      categoria: "Acessórios",
      subcategoria: "Cabos e fontes",
    });
  });

  it("extracts single-line product + price entries", () => {
    const msg = `
MacBook Air M3 16GB 512GB - R$ 7.200
AirPods Pro 2 USB-C R$ 1.350,00
`;
    const items = parseSupplierListLocally(msg);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ nome: "MacBook Air M3 16GB 512GB", custo: 7200, categoria: "Notebooks e Mac" });
    expect(items[1]).toMatchObject({ nome: "AirPods Pro 2 USB-C", custo: 1350, categoria: "Áudio" });
  });
});
