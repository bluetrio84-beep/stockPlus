export const getPriceTrend = (priceObj) => {
    if (!priceObj) return { isUp: false, isDown: false, sign: '' };
    const diff = parseFloat(String(priceObj.change ?? '0').replace(/,/g, ''));
    const rate = parseFloat(String(priceObj.changeRate ?? '0').replace(/,/g, ''));
    const isUp = diff > 0 || rate > 0 || priceObj.priceSign === '2' || priceObj.priceSign === '1';
    const isDown = diff < 0 || rate < 0 || priceObj.priceSign === '5' || priceObj.priceSign === '4';
    return {
        isUp,
        isDown,
        sign: isUp ? '+' : ''
    };
};

export const formatMacroValue = (val, unit = '') => {
    if (val === undefined || val === null || val === '') return '-';
    const num = parseFloat(String(val).replace(/,/g, ''));
    if (Number.isNaN(num)) return String(val);
    const formatted = num >= 1000
        ? num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return unit === '$' ? `$${formatted}` : (unit ? `${formatted}${unit}` : formatted);
};

export const formatRateValue = (val) => {
    if (val === undefined || val === null || val === '') return '0.00%';
    const num = parseFloat(String(val).replace(/,/g, ''));
    if (Number.isNaN(num)) return '0.00%';
    return `${num > 0 ? '+' : ''}${num.toFixed(2)}%`;
};

export const extractInsightHeadline = (insight) => {
    if (!insight) return '오늘의 글로벌 시황 및 AI 분석 리포트를 불러오는 중입니다.';
    const raw = insight.summary || insight.content || insight.marketInsight || '';
    const cleaned = raw.replace(/[#*`>-]/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return '최신 AI 시황 브리핑을 확인하세요.';
    return cleaned.length > 150 ? `${cleaned.slice(0, 150)}...` : cleaned;
};
