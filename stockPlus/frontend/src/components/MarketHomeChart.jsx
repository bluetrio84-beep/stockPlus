import React, { useEffect, useRef } from 'react';
import { createChart, ColorType } from 'lightweight-charts';

const MarketHomeChart = ({ data = [], chartType = 'area', height = 320, isPositive = true }) => {
    const containerRef = useRef(null);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const isDark = !document.documentElement.classList.contains('theme-light');
        const textColor = isDark ? '#94a3b8' : '#475569';
        const gridColor = isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.06)';
        const accentColor = isPositive ? '#f43f5e' : '#3b82f6';

        const chart = createChart(container, {
            width: container.clientWidth,
            height,
            layout: {
                background: { type: ColorType.Solid, color: 'transparent' },
                textColor,
                fontFamily: 'Inter, Pretendard, system-ui, sans-serif',
                fontSize: 11,
            },
            grid: {
                vertLines: { color: gridColor },
                horzLines: { color: gridColor },
            },
            crosshair: {
                vertLine: { width: 1, color: 'rgba(99, 102, 241, 0.5)', style: 2 },
                horzLine: { width: 1, color: 'rgba(99, 102, 241, 0.5)', style: 2 },
            },
            rightPriceScale: {
                borderVisible: false,
                scaleMargins: { top: 0.12, bottom: 0.12 },
            },
            timeScale: {
                borderVisible: false,
                timeVisible: true,
                secondsVisible: false,
            },
            handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
            handleScale: { mouseWheel: true, pinch: true },
        });

        const cleanData = (Array.isArray(data) ? data : [])
            .map((item) => {
                const time = item.date || item.time;
                const open = parseFloat(item.open);
                const high = parseFloat(item.high);
                const low = parseFloat(item.low);
                const close = parseFloat(item.close);
                if (!time || Number.isNaN(close) || close <= 0) return null;
                return {
                    time,
                    open: Number.isNaN(open) ? close : open,
                    high: Number.isNaN(high) ? close : high,
                    low: Number.isNaN(low) ? close : low,
                    close,
                };
            })
            .filter(Boolean)
            .sort((a, b) => (a.time > b.time ? 1 : a.time < b.time ? -1 : 0));

        // Deduplicate identical timestamps
        const deduped = [];
        const seen = new Set();
        for (const row of cleanData) {
            const key = String(row.time);
            if (!seen.has(key)) {
                seen.add(key);
                deduped.push(row);
            }
        }

        if (deduped.length > 0) {
            if (chartType === 'candle') {
                const candleSeries = chart.addCandlestickSeries({
                    upColor: '#f43f5e',
                    downColor: '#3b82f6',
                    borderVisible: false,
                    wickUpColor: '#f43f5e',
                    wickDownColor: '#3b82f6',
                });
                candleSeries.setData(deduped);
            } else {
                const areaSeries = chart.addAreaSeries({
                    lineColor: accentColor,
                    topColor: isPositive ? 'rgba(244, 63, 94, 0.28)' : 'rgba(59, 130, 246, 0.28)',
                    bottomColor: isPositive ? 'rgba(244, 63, 94, 0.0)' : 'rgba(59, 130, 246, 0.0)',
                    lineWidth: 2.5,
                    priceLineVisible: true,
                    lastValueVisible: true,
                });
                areaSeries.setData(deduped.map((d) => ({ time: d.time, value: d.close })));
            }
            chart.timeScale().fitContent();
        }

        const resizeObserver = new ResizeObserver((entries) => {
            if (!entries.length) return;
            const { width } = entries[0].contentRect;
            if (width > 0) chart.applyOptions({ width });
        });
        resizeObserver.observe(container);

        return () => {
            resizeObserver.disconnect();
            chart.remove();
        };
    }, [data, chartType, height, isPositive]);

    return <div ref={containerRef} className="w-full" style={{ height }} />;
};

export default MarketHomeChart;
