import * as XLSX from 'xlsx';
import type { InvestmentAssetClass } from '../types/finance';
import {
  fetchMarketHistoryMetrics,
  normalizeTicker,
  searchMarketInstruments,
} from './marketQuotes';

export interface DegiroPosition {
  id: string;
  productName: string;
  isin: string;
  ticker: string;
  shares: number;
  price: number;
  valueEur: number;
  costBasisEur: number;
  expectedReturnPct: number;
  volatilityPct: number;
  terPct?: number;
  assetClass: InvestmentAssetClass;
  isCash: boolean;
  sourceType: 'portfolio' | 'transactions';
}

const KNOWN_ISIN_MAP: Record<string, { ticker: string; assetClass: InvestmentAssetClass; terPct?: number }> = {
  IE00B4L5Y983: { ticker: 'IWDA.AS', assetClass: 'etf', terPct: 0.2 },
  IE00BK5BQT80: { ticker: 'VWCE.DE', assetClass: 'etf', terPct: 0.22 },
  IE00B3RBWM25: { ticker: 'VWRL.AS', assetClass: 'etf', terPct: 0.22 },
  IE00B5BMR087: { ticker: 'CSPX.AS', assetClass: 'etf', terPct: 0.07 },
  IE00BKM4GZ66: { ticker: 'EMIM.AS', assetClass: 'etf', terPct: 0.18 },
  IE00B4L5YC18: { ticker: 'IEMA.AS', assetClass: 'etf', terPct: 0.18 },
  IE00BF4RFH31: { ticker: 'IUSN.DE', assetClass: 'etf', terPct: 0.35 },
  IE00B4WXJJ64: { ticker: 'EUNA.DE', assetClass: 'obligatie', terPct: 0.1 },
  LU0274208692: { ticker: 'XMWO.DE', assetClass: 'etf', terPct: 0.19 },
  IE000716YHJ7: { ticker: 'FWRA.DE', assetClass: 'etf', terPct: 0.15 },
  IE00B3XXRP09: { ticker: 'VUSA.AS', assetClass: 'etf', terPct: 0.07 },
  JE00B1VS3770: { ticker: 'PHAU.AS', assetClass: 'etc', terPct: 0.39 },
  DE000A0S9GB0: { ticker: '4GLD.DE', assetClass: 'etc', terPct: 0.0 },
  IE00B579F325: { ticker: 'SGLD.MI', assetClass: 'etc', terPct: 0.12 },
  IE00B4ND3602: { ticker: 'IGLN.L', assetClass: 'etc', terPct: 0.12 },
  IE00B4NCWG09: { ticker: 'SSLN.L', assetClass: 'etc', terPct: 0.2 },
  NL0000235190: { ticker: 'AIR.PA', assetClass: 'aandeel' },
  NL0010273215: { ticker: 'ASML.AS', assetClass: 'aandeel' },
  NL0000009165: { ticker: 'HEIA.AS', assetClass: 'aandeel' },
  NL0011821202: { ticker: 'INGA.AS', assetClass: 'aandeel' },
  BE0003565737: { ticker: 'KBC.BR', assetClass: 'aandeel' },
  BE0003717312: { ticker: 'SOF.BR', assetClass: 'aandeel' },
  BE0003766806: { ticker: 'GBLB.BR', assetClass: 'aandeel' },
  BE0974293251: { ticker: 'ABI.BR', assetClass: 'aandeel' },
  BE0003470755: { ticker: 'SOLB.BR', assetClass: 'aandeel' },
  BE0003604155: { ticker: 'LOTB.BR', assetClass: 'aandeel' },
  BE0974258874: { ticker: 'WDP.BR', assetClass: 'aandeel' },
  BE0003593044: { ticker: 'COFB.BR', assetClass: 'aandeel' },
  BE0003856730: { ticker: 'ACKB.BR', assetClass: 'aandeel' },
  US0378331005: { ticker: 'AAPL', assetClass: 'aandeel' },
  US5949181045: { ticker: 'MSFT', assetClass: 'aandeel' },
  US02079K3059: { ticker: 'GOOGL', assetClass: 'aandeel' },
  US0231351067: { ticker: 'AMZN', assetClass: 'aandeel' },
  US67066G1040: { ticker: 'NVDA', assetClass: 'aandeel' },
  US88160R1014: { ticker: 'TSLA', assetClass: 'aandeel' },
};

function parseEuNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val !== 'string') return 0;
  let s = val.trim().replace(/[€$£\s]/g, '');
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

function findCol(headers: string[], candidates: string[]): number {
  const lower = headers.map((h) => h.trim().toLowerCase());
  for (const c of candidates) {
    const exactIdx = lower.findIndex((h) => h === c);
    if (exactIdx !== -1) return exactIdx;
  }
  for (const c of candidates) {
    const idx = lower.findIndex((h) => h.includes(c));
    if (idx !== -1) return idx;
  }
  return -1;
}

function inferAssetClass(name: string, quoteType?: string): InvestmentAssetClass {
  const upper = `${name} ${quoteType || ''}`.toUpperCase();
  if (
    /\bETC\b|\bETN\b|PHYSICAL GOLD|PHYSICAL SILVER|XETRA-GOLD|COMMODIT|WISDOMTREE.*(GOLD|SILVER|METAL|OIL|COMMOD)/.test(
      upper,
    )
  ) {
    return 'etc';
  }
  if (
    upper.includes('ETF') ||
    upper.includes('UCITS') ||
    upper.includes('ISHARES') ||
    upper.includes('VANGUARD') ||
    upper.includes('XTRACKERS') ||
    upper.includes('AMUNDI') ||
    upper.includes('SPDR')
  ) {
    return 'etf';
  }
  if (upper.includes('BOND') || upper.includes('OBLIGAT') || upper.includes('TREASURY')) {
    return 'obligatie';
  }
  if (upper.includes('FUND') || upper.includes('FONDS')) {
    return 'fonds';
  }
  return 'aandeel';
}

export async function parseDegiroStatement(file: File): Promise<DegiroPosition[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: '',
  });
  if (rows.length < 2) return [];

  const headers = (rows[0] as unknown[]).map((c) => String(c ?? ''));
  const colDate = findCol(headers, ['datum', 'date']);
  const colOrderId = findCol(headers, ['order id', 'order-id']);
  const colProduct = findCol(headers, ['product', 'naam', 'omschrijving']);
  const colIsin = findCol(headers, ['symbool/isin', 'symbol/isin', 'isin']);
  const colTicker = findCol(headers, ['ticker', 'symbool', 'symbol']);
  const colShares = findCol(headers, ['aantal', 'quantity', 'qty', 'stuks']);
  const colPrice = findCol(headers, ['slotkoers', 'koers', 'closing', 'price', 'close']);
  const colValueEur = findCol(headers, [
    'waarde in eur',
    'value in eur',
    'totaal eur',
    'totaal',
    'waarde',
    'value',
  ]);

  if (colProduct === -1 && colIsin === -1) {
    throw new Error(
      'Kon geen DEGIRO-kolommen herkennen. Upload een DEGIRO Portefeuille-export (Portfolio.csv/.xlsx) of Transactieoverzicht (Transactions.csv/.xlsx).',
    );
  }

  // Detect whether this is a DEGIRO Transactions export (has Date + Total/Order ID and signed quantities)
  const isTransactionsExport =
    colDate !== -1 &&
    colShares !== -1 &&
    (colOrderId !== -1 ||
      headers.some((h) => /transactiekosten|wisselkoers|beurs|exchange/i.test(h)));

  if (isTransactionsExport) {
    // Replay transactions chronologically (DEGIRO exports newest-first, so iterate bottom-to-top)
    const agg = new Map<
      string,
      { productName: string; isin: string; shares: number; costBasisEur: number; lastPriceEur: number }
    >();

    for (let i = rows.length - 1; i >= 1; i--) {
      const row = rows[i] as unknown[];
      const productName = colProduct !== -1 ? String(row[colProduct] ?? '').trim() : '';
      const rawIsin = colIsin !== -1 ? String(row[colIsin] ?? '').trim().toUpperCase() : '';
      const isinMatch = rawIsin.match(/[A-Z]{2}[A-Z0-9]{10}/);
      const isin = isinMatch ? isinMatch[0] : '';
      const qty = parseEuNumber(row[colShares]);
      if ((!productName && !isin) || qty === 0) continue;

      const totalSigned = colValueEur !== -1 ? parseEuNumber(row[colValueEur]) : 0;
      const unitPrice = colPrice !== -1 ? Math.abs(parseEuNumber(row[colPrice])) : 0;
      const tradeEur =
        Math.abs(totalSigned) > 0 ? Math.abs(totalSigned) : Math.abs(qty) * unitPrice;

      const key = isin || productName.toUpperCase();
      const cur = agg.get(key) ?? {
        productName: productName || isin,
        isin,
        shares: 0,
        costBasisEur: 0,
        lastPriceEur: unitPrice,
      };

      if (qty > 0) {
        cur.shares += qty;
        cur.costBasisEur += tradeEur;
      } else {
        // Proportional cost basis reduction on sell
        const sellQty = Math.abs(qty);
        if (cur.shares > 0) {
          const ratio = Math.min(1, sellQty / cur.shares);
          cur.costBasisEur = Math.max(0, cur.costBasisEur * (1 - ratio));
        }
        cur.shares = Math.max(0, cur.shares - sellQty);
      }
      if (unitPrice > 0) cur.lastPriceEur = unitPrice;
      agg.set(key, cur);
    }

    const result: DegiroPosition[] = [];
    let idx = 0;
    for (const item of agg.values()) {
      const cleanShares = Math.round(item.shares * 1_000_000) / 1_000_000;
      if (cleanShares <= 0.00001) continue;
      const known = item.isin ? KNOWN_ISIN_MAP[item.isin] : undefined;
      const estVal = Math.round(cleanShares * item.lastPriceEur * 100) / 100;
      result.push({
        id: `degiro_tx_${idx++}_${item.isin || item.productName}`,
        productName: item.productName,
        isin: item.isin,
        ticker: known?.ticker ?? '',
        shares: cleanShares,
        price: item.lastPriceEur,
        valueEur: estVal > 0 ? estVal : Math.round(item.costBasisEur * 100) / 100,
        costBasisEur: Math.round(item.costBasisEur * 100) / 100,
        expectedReturnPct: 7.0,
        volatilityPct: 14.5,
        terPct: known?.terPct,
        assetClass: known?.assetClass ?? inferAssetClass(item.productName),
        isCash: false,
        sourceType: 'transactions',
      });
    }
    return result;
  }

  // Standard DEGIRO Portfolio.csv / .xlsx
  const positions: DegiroPosition[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] as unknown[];
    const productName = colProduct !== -1 ? String(row[colProduct] ?? '').trim() : '';
    const rawIsinOrSym = colIsin !== -1 ? String(row[colIsin] ?? '').trim() : '';
    const explicitTicker =
      colTicker !== -1 && colTicker !== colIsin ? String(row[colTicker] ?? '').trim() : '';
    const shares = colShares !== -1 ? parseEuNumber(row[colShares]) : 0;
    const price = colPrice !== -1 ? parseEuNumber(row[colPrice]) : 0;
    const valueEur = colValueEur !== -1 ? parseEuNumber(row[colValueEur]) : shares * price;

    if (!productName && !rawIsinOrSym) continue;

    const isCashRow =
      /cash\s*&?\s*cash\s*fund|vrije\s*ruimte|flatex\s*cash|geldmarkt/i.test(productName) ||
      (/^EUR$/i.test(rawIsinOrSym) && shares === 0);

    if (isCashRow) {
      const cashEur = valueEur > 0 ? valueEur : shares;
      if (cashEur > 0.5) {
        positions.push({
          id: `degiro_cash_${i}`,
          productName: 'DEGIRO Vrije Ruimte (Cash EUR)',
          isin: '',
          ticker: '',
          shares: 0,
          price: 0,
          valueEur: Math.round(cashEur * 100) / 100,
          costBasisEur: Math.round(cashEur * 100) / 100,
          expectedReturnPct: 1.5,
          volatilityPct: 0.5,
          assetClass: 'cash',
          isCash: true,
          sourceType: 'portfolio',
        });
      }
      continue;
    }

    if (shares <= 0 && valueEur <= 0) continue;

    const isinMatch = rawIsinOrSym.toUpperCase().match(/[A-Z]{2}[A-Z0-9]{10}/);
    const isin = isinMatch ? isinMatch[0] : '';
    const known = isin ? KNOWN_ISIN_MAP[isin] : undefined;
    const ticker =
      normalizeTicker(explicitTicker) ||
      known?.ticker ||
      (!isin && rawIsinOrSym ? normalizeTicker(rawIsinOrSym) : '');

    const computedVal = valueEur > 0 ? valueEur : shares * price;
    positions.push({
      id: `degiro_pos_${i}_${isin || productName}`,
      productName: productName || isin || 'DEGIRO Positie',
      isin,
      ticker,
      shares,
      price,
      valueEur: Math.round(computedVal * 100) / 100,
      costBasisEur: 0,
      expectedReturnPct: 7.0,
      volatilityPct: 14.5,
      terPct: known?.terPct,
      assetClass: known?.assetClass ?? inferAssetClass(productName),
      isCash: false,
      sourceType: 'portfolio',
    });
  }

  return positions;
}

/**
 * Zoekt ontbrekende tickers automatisch op via ISIN / productnaam op Yahoo Finance
 * en verrijkt posities met live EUR-koers, historisch CAGR (%) en volatiliteit (%).
 */
export async function enrichDegiroPositionsWithMarketData(
  positions: DegiroPosition[],
): Promise<DegiroPosition[]> {
  const enriched = await Promise.all(
    positions.map(async (pos) => {
      if (pos.isCash) return pos;
      let resolvedTicker = pos.ticker;
      let resolvedAssetClass = pos.assetClass;

      if (!resolvedTicker && (pos.isin || pos.productName)) {
        const results = await searchMarketInstruments(pos.isin || pos.productName);
        if (results.length > 0) {
          resolvedTicker = results[0].symbol;
          resolvedAssetClass = inferAssetClass(pos.productName, results[0].quoteType);
        }
      }

      if (!resolvedTicker) return pos;

      try {
        const hist = await fetchMarketHistoryMetrics(resolvedTicker);
        const bestCagr =
          hist.cagr10YPct ??
          hist.cagr5YPct ??
          hist.cagr3YPct ??
          hist.cagrMaxPct ??
          hist.return1YPct;
        const liveValEur =
          pos.shares > 0 && hist.currentPriceEur > 0
            ? Math.round(pos.shares * hist.currentPriceEur * 100) / 100
            : pos.valueEur;
        return {
          ...pos,
          ticker: hist.symbol,
          price: hist.currentPriceEur > 0 ? hist.currentPriceEur : pos.price,
          valueEur:
            pos.sourceType === 'transactions' && liveValEur > 0
              ? liveValEur
              : pos.valueEur || liveValEur,
          expectedReturnPct:
            bestCagr !== null
              ? Math.max(-15, Math.min(35, Math.round(bestCagr * 100) / 100))
              : pos.expectedReturnPct,
          volatilityPct: hist.volatilityPct !== null ? hist.volatilityPct : pos.volatilityPct,
          assetClass: resolvedAssetClass,
        };
      } catch {
        return { ...pos, ticker: resolvedTicker, assetClass: resolvedAssetClass };
      }
    }),
  );
  return enriched;
}
