export const STOCK_SECTOR_GROUPS = [
  {
    id: 'ai-semiconductors',
    label: 'AI & Semiconductors',
    symbols: ['NVDA', 'AMD', 'AVGO', 'MU', 'PLTR', 'SMCI', 'ARM', 'TSM', 'QCOM', 'INTC', 'ASML']
  },
  {
    id: 'mega-cap-technology',
    label: 'Mega-cap Technology',
    symbols: ['AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'ORCL', 'CRM', 'ADBE', 'IBM', 'CSCO']
  },
  {
    id: 'financials',
    label: 'Financials',
    symbols: ['JPM', 'BAC', 'GS', 'MS', 'WFC', 'C', 'BLK', 'SCHW', 'V', 'MA']
  },
  {
    id: 'energy',
    label: 'Energy',
    symbols: ['XOM', 'CVX', 'SLB', 'COP', 'EOG', 'PSX', 'MPC', 'OXY', 'FANG', 'KMI']
  },
  {
    id: 'healthcare',
    label: 'Healthcare',
    symbols: ['LLY', 'UNH', 'JNJ', 'ABBV', 'MRK', 'PFE', 'AMGN', 'ISRG', 'ABT', 'TMO']
  },
  {
    id: 'consumer-retail',
    label: 'Consumer & Retail',
    symbols: ['WMT', 'COST', 'HD', 'PG', 'KO', 'PEP', 'MCD', 'NKE', 'LOW', 'TGT']
  }
];

export const SECTOR_STOCK_SYMBOLS = [...new Set(
  STOCK_SECTOR_GROUPS.flatMap((group) => group.symbols)
)];
