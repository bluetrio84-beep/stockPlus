import React, { useState, useEffect, useRef } from 'react';
import InvestmentJournalDesktop from './InvestmentJournal_Desktop';
import InvestmentJournalMobile from './InvestmentJournal_Mobile';

const InvestmentJournal = () => {
    const [notes, setNotes] = useState([]);
    const [selectedNote, setSelectedNote] = useState(null);
    const [isEditing, setIsEditing] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterCategory, setCategory] = useState('ALL');
    const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
    
    // 상태 보강
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [noteToDelete, setNoteToDelete] = useState(null);
    const [isBlogModalOpen, setIsBlogModalOpen] = useState(false);
    const [nidAut, setNidAut] = useState('');
    const [nidSes, setNidSes] = useState('');
    const [isPublishingBlog, setIsPublishingBlog] = useState(false);
    const [stockSearchResults, setStockSearchResults] = useState([]);
    const [showStockSearch, setShowStockSearch] = useState(false);

    const [currentPage, setCurrentPage] = useState(1);
    const pageSize = 6;
    const [notification, setNotification] = useState(null);
    const [notifType, setNotifType] = useState('SUCCESS');

    const editorRef = useRef(null);
    const editorInitKeyRef = useRef(null);
    const savedRangeRef = useRef(null);
    const fileInputRef = useRef(null);
    const isComposing = useRef(false); // [v35.60] 한글 조합 상태 추적
    const draftTimerRef = useRef(null);
    const [draftSavedAt, setDraftSavedAt] = useState(null);
    const [isInsertingSnapshot, setIsInsertingSnapshot] = useState(false);

    const getDraftKey = (note) => `stockplus_journal_draft_${note?.id || 'new'}`;

    const clearDraft = (note) => {
        try { localStorage.removeItem(getDraftKey(note)); } catch (_) {}
        setDraftSavedAt(null);
    };

    const saveDraftNow = (noteObj) => {
        if (!noteObj) return;
        try {
            const content = editorRef.current ? editorRef.current.innerHTML : (noteObj.content || '');
            const hasBody = (noteObj.title && noteObj.title.trim()) || (content && content !== '<br>' && content.trim());
            if (!hasBody) return;
            localStorage.setItem(getDraftKey(noteObj), JSON.stringify({
                title: noteObj.title || '',
                category: noteObj.category || 'GENERAL',
                refCode: noteObj.refCode || '',
                stockName: noteObj.stockName || '',
                content,
                savedAt: Date.now()
            }));
            setDraftSavedAt(new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }));
        } catch (_) {}
    };

    const scheduleDraftSave = () => {
        if (!isEditing || !selectedNote) return;
        if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
        draftTimerRef.current = setTimeout(() => saveDraftNow(selectedNote), 1000);
    };

    useEffect(() => {
        if (!isEditing) return;
        const onBeforeUnload = (e) => {
            saveDraftNow(selectedNote);
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', onBeforeUnload);
            if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
        };
    }, [isEditing, selectedNote]);

    const restoreDraftIfExists = (noteObj) => {
        try {
            const raw = localStorage.getItem(getDraftKey(noteObj));
            if (!raw) return noteObj;
            const draft = JSON.parse(raw);
            if (draft && (draft.title || draft.content)) {
                // [v61.20] DB 수정 시각보다 오래된 임시저장본은 자동 무시해 구버전 HTML 되살아남 방지
                const noteUpdatedMs = noteObj?.updatedAt ? new Date(noteObj.updatedAt).getTime() : 0;
                if (noteUpdatedMs && draft.savedAt && draft.savedAt < noteUpdatedMs) {
                    clearDraft(noteObj);
                    return noteObj;
                }
                const when = draft.savedAt ? new Date(draft.savedAt).toLocaleString('ko-KR') : '이전';
                if (window.confirm(`임시저장된 내용(${when})이 있습니다. 복구할까요?`)) {
                    setDraftSavedAt('복구됨');
                    return {
                        ...noteObj,
                        title: draft.title ?? noteObj.title,
                        category: draft.category ?? noteObj.category,
                        refCode: draft.refCode ?? noteObj.refCode,
                        stockName: draft.stockName ?? noteObj.stockName,
                        content: draft.content ?? noteObj.content
                    };
                } else {
                    clearDraft(noteObj);
                }
            }
        } catch (_) {}
        return noteObj;
    };

    const insertHtmlAtCursor = (html) => {
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        let inserted = false;
        try {
            inserted = document.execCommand('insertHTML', false, html);
        } catch (_) {
            inserted = false;
        }
        if (!inserted) {
            el.innerHTML = (el.innerHTML || '') + html;
        }
        const updated = el.innerHTML;
        setSelectedNote(prev => prev ? { ...prev, content: updated } : prev);
        scheduleDraftSave();
    };

    const categories = [
        { id: 'ALL', label: '전체', color: 'bg-slate-500' },
        { id: 'JOURNAL', label: '매매일지', color: 'bg-indigo-500' },
        { id: 'ANALYSIS', label: '종목분석', color: 'bg-emerald-500' },
        { id: 'STRATEGY', label: '투자전략', color: 'bg-rose-500' },
        { id: 'STUDY', label: '학습기록', color: 'bg-amber-500' },
        { id: 'GENERAL', label: '기타/끄적임', color: 'bg-cyan-500' },
    ];

    useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < 1024);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const showNotification = (msg, type = 'SUCCESS') => {
        setNotification(msg);
        setNotifType(type);
        setTimeout(() => setNotification(null), 3000);
    };

    const getApiUrl = (id = null) => {
        const base = 'api/dashboard/notes';
        return id ? `${base}/${id}` : base;
    };

    const fetchNotes = async () => {
        setIsLoading(true);
        try {
            const token = localStorage.getItem('token');
            const response = await fetch(getApiUrl(), {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (response.ok) {
                const data = await response.json();
                setNotes(data);
            }
        } catch (error) {
            console.error('Fetch error:', error);
        } finally {
            setIsLoading(false);
        }
    };

    // [v36.72] 일지 상세 조회 및 조회수 증가 처리
    const handleNoteClick = async (note) => {
        setSelectedNote(note);
        setIsEditing(false);
        
        try {
            const token = localStorage.getItem('token');
            const response = await fetch(getApiUrl(note.id), {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (response.ok) {
                const updatedNote = await response.json();
                setSelectedNote(updatedNote);
                // 리스트에서도 조회수 반영
                setNotes(prev => prev.map(n => n.id === updatedNote.id ? updatedNote : n));
            }
        } catch (error) {
            console.error('Detail fetch error:', error);
        }
    };

    const searchStocks = async (query) => {
        if (!query || query.length < 1) {
            setStockSearchResults([]);
            setShowStockSearch(false);
            return;
        }
        try {
            const token = localStorage.getItem('token');
            const response = await fetch(`api/stocks/search?keyword=${encodeURIComponent(query)}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (response.ok) {
                const data = await response.json();
                setStockSearchResults(data);
                setShowStockSearch(true);
            }
        } catch (error) {
            console.error('Stock search error:', error);
        }
    };

    const selectStock = (stock) => {
        setSelectedNote({
            ...selectedNote,
            refCode: stock.stockCode,
            stockName: stock.stockName
        });
        setShowStockSearch(false);
    };

    useEffect(() => { fetchNotes(); }, []);

    // [v60.4] contentEditable DOM을 최초 편집 진입/노트 전환 시 1회만 초기화 (리렌더 시 본문 초기화 버그 차단)
    useEffect(() => {
        if (!isEditing) {
            editorInitKeyRef.current = null;
            return;
        }
        if (!editorRef.current) return;
        const initKey = `${selectedNote?.id ?? 'new'}`;
        if (editorInitKeyRef.current !== initKey) {
            editorRef.current.innerHTML = selectedNote?.content || '';
            editorInitKeyRef.current = initKey;
        }
    }, [isEditing, selectedNote?.id]);

    // [v61.18] <select> 클릭 시 포커스 이동 전 선택 영역 보존
    const saveEditorRange = () => {
        const el = editorRef.current;
        if (!el) return;
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
            savedRangeRef.current = sel.getRangeAt(0).cloneRange();
        }
    };

    const getActiveEditorRange = () => {
        const el = editorRef.current;
        if (!el) return null;
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
            return { sel, range: sel.getRangeAt(0) };
        }
        if (savedRangeRef.current && el.contains(savedRangeRef.current.startContainer)) {
            el.focus();
            const restored = savedRangeRef.current.cloneRange();
            sel.removeAllRanges();
            sel.addRange(restored);
            return { sel, range: restored };
        }
        return null;
    };

    // [v35.90 / v61.17 / v61.18] 블록 경계 보존 + 중첩 color/font-size 제거로 정확한 범위 스타일 적용
    const stripInnerColors = (root) => {
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll('*').forEach((node) => {
            if (node.style && node.style.color) {
                node.style.color = '';
                if (!node.getAttribute('style')) node.removeAttribute('style');
            }
            if (node.tagName === 'FONT' && node.hasAttribute('color')) {
                node.removeAttribute('color');
            }
        });
    };

    const stripInnerFontSize = (root) => {
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll('*').forEach((node) => {
            if (node.style && (node.style.fontSize || node.style.lineHeight)) {
                node.style.fontSize = '';
                node.style.lineHeight = '';
                if (!node.getAttribute('style')) node.removeAttribute('style');
            }
            if (node.tagName === 'FONT' && node.hasAttribute('size')) {
                node.removeAttribute('size');
            }
        });
    };

    const applyStyleToFragment = (frag, applyFn) => {
        const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'HR', 'PRE']);
        const hasBlock = Array.from(frag.childNodes).some(
            (n) => n.nodeType === 1 && (BLOCK_TAGS.has(n.tagName) || (n.querySelector && n.querySelector('div,p,li,table,tr,td,th,hr')))
        );
        if (!hasBlock) {
            const spanEl = document.createElement('span');
            applyFn(spanEl);
            spanEl.appendChild(frag);
            return spanEl;
        }
        const walkText = (node) => {
            Array.from(node.childNodes).forEach((child) => {
                if (child.nodeType === 3) {
                    if (child.nodeValue && child.nodeValue.length > 0) {
                        const sp = document.createElement('span');
                        applyFn(sp);
                        sp.textContent = child.nodeValue;
                        node.replaceChild(sp, child);
                    }
                } else if (child.nodeType === 1 && !['IMG', 'BR', 'HR'].includes(child.tagName)) {
                    walkText(child);
                }
            });
        };
        walkText(frag);
        return frag;
    };

    const execCommand = (command, value = null) => {
        const el = editorRef.current;
        if (command === 'foreColor' && el) {
            const ctx = getActiveEditorRange();
            if (ctx) {
                const { sel, range } = ctx;
                if (!range.collapsed) {
                    try {
                        const frag = range.extractContents();
                        if (frag.childNodes.length === 0) return;
                        stripInnerColors(frag);
                        if (value === 'var(--theme-text)') {
                            // [v61.19] 바깥 조상(<span style="color:#f87171">, <font color>)이 색상을 갖고 있으면 초기화 시 명시적으로 var(--theme-text) 덮어쓰기
                            let _p = range.commonAncestorContainer;
                            let _inColoredAncestor = false;
                            while (_p && _p !== el) {
                                if (_p.nodeType === 1 && ((_p.style && _p.style.color) || (_p.tagName === 'FONT' && _p.hasAttribute('color')))) {
                                    _inColoredAncestor = true;
                                    break;
                                }
                                _p = _p.parentNode;
                            }
                            if (_inColoredAncestor) {
                                const resetWrapped = applyStyleToFragment(frag, (s) => { s.style.color = 'var(--theme-text)'; });
                                const firstN = resetWrapped.nodeType === 11 ? resetWrapped.firstChild : resetWrapped;
                                const lastN = resetWrapped.nodeType === 11 ? resetWrapped.lastChild : resetWrapped;
                                range.insertNode(resetWrapped);
                                if (firstN && lastN) {
                                    const nextRange = document.createRange();
                                    nextRange.setStartBefore(firstN);
                                    nextRange.setEndAfter(lastN);
                                    sel.removeAllRanges();
                                    sel.addRange(nextRange);
                                }
                            } else {
                                range.insertNode(frag);
                            }
                        } else {
                            const wrapped = applyStyleToFragment(frag, (s) => { s.style.color = value; });
                            const firstNode = wrapped.nodeType === 11 ? wrapped.firstChild : wrapped;
                            const lastNode = wrapped.nodeType === 11 ? wrapped.lastChild : wrapped;
                            range.insertNode(wrapped);
                            if (firstNode && lastNode) {
                                const nextRange = document.createRange();
                                nextRange.setStartBefore(firstNode);
                                nextRange.setEndAfter(lastNode);
                                sel.removeAllRanges();
                                sel.addRange(nextRange);
                            }
                        }
                        savedRangeRef.current = null;
                        cleanupEmptyInlineTags(el);
                        scheduleDraftSave();
                        return;
                    } catch (_) {}
                } else {
                    const spanEl = document.createElement('span');
                    spanEl.style.color = value;
                    spanEl.appendChild(document.createTextNode('\u200B'));
                    range.insertNode(spanEl);
                    const nextRange = document.createRange();
                    nextRange.setStart(spanEl.firstChild, 1);
                    nextRange.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(nextRange);
                    savedRangeRef.current = null;
                    scheduleDraftSave();
                    return;
                }
            }
        }
        if (command === 'foreColor' && value === 'var(--theme-text)') {
            document.execCommand('removeFormat', false, null);
        } else {
            document.execCommand(command, false, value);
        }
        if (el) el.focus();
        scheduleDraftSave();
    };

    const applyFontSizePx = (px) => {
        const sizePx = Number(px);
        if (!sizePx || !editorRef.current) return;
        const ctx = getActiveEditorRange();
        if (ctx) {
            const { sel, range } = ctx;
            if (!range.collapsed) {
                try {
                    const frag = range.extractContents();
                    if (frag.childNodes.length === 0) return;
                    stripInnerFontSize(frag);
                    const wrapped = applyStyleToFragment(frag, (s) => {
                        s.style.fontSize = `${sizePx}px`;
                        s.style.lineHeight = '1.5';
                    });
                    const firstNode = wrapped.nodeType === 11 ? wrapped.firstChild : wrapped;
                    const lastNode = wrapped.nodeType === 11 ? wrapped.lastChild : wrapped;
                    range.insertNode(wrapped);
                    if (firstNode && lastNode) {
                        const nextRange = document.createRange();
                        nextRange.setStartBefore(firstNode);
                        nextRange.setEndAfter(lastNode);
                        sel.removeAllRanges();
                        sel.addRange(nextRange);
                    }
                } catch (_) {
                    const selectedText = range.toString();
                    if (selectedText) {
                        const span = `<span style="font-size:${sizePx}px;line-height:1.5;">${selectedText
                            .replace(/&/g, '&amp;')
                            .replace(/</g, '&lt;')
                            .replace(/>/g, '&gt;')
                            .replace(/\n/g, '<br/>')}</span>`;
                        document.execCommand('insertHTML', false, span);
                    }
                }
            } else {
                const spanEl = document.createElement('span');
                spanEl.style.fontSize = `${sizePx}px`;
                spanEl.style.lineHeight = '1.5';
                spanEl.appendChild(document.createTextNode('\u200B'));
                range.insertNode(spanEl);
                const nextRange = document.createRange();
                nextRange.setStart(spanEl.firstChild, 1);
                nextRange.collapse(true);
                sel.removeAllRanges();
                sel.addRange(nextRange);
            }
            savedRangeRef.current = null;
            scheduleDraftSave();
        }
    };

    const uploadAndInsertImage = async (file) => {
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
            alert('이미지 용량이 너무 큽니다. (최대 5MB 이하만 업로드 가능)');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
        }
        const currentHTML = editorRef.current ? editorRef.current.innerHTML : (selectedNote?.content || '');
        setSelectedNote(prev => prev ? ({ ...prev, content: currentHTML }) : prev);
        setIsLoading(true);
        try {
            const token = localStorage.getItem('token');
            const formData = new FormData();
            formData.append('image', file);
            const response = await fetch('api/dashboard/notes/upload', {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
                body: formData
            });
            if (response.ok) {
                const data = await response.json();
                const imgUrl = data.url;
                const imgTag = `<img src="${imgUrl}" style="max-width: 100%; border-radius: 12px; margin: 10px 0; border: 1px solid #334155; box-shadow: 0 10px 30px rgba(0,0,0,0.5);" />`;
                insertHtmlAtCursor(imgTag);
                showNotification('이미지가 커서 위치에 삽입되었습니다.');
            } else {
                showNotification('이미지 업로드에 실패했습니다.', 'ERROR');
            }
        } catch (error) {
            console.error('Upload error:', error);
            showNotification('서버 통신 오류가 발생했습니다.', 'ERROR');
        } finally {
            setIsLoading(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleImageUpload = async (e) => {
        const file = e.target.files?.[0];
        if (file) await uploadAndInsertImage(file);
    };

    const handleEditorPaste = async (e) => {
        const items = e.clipboardData?.items;
        if (!items) return;
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.type && item.type.startsWith('image/')) {
                e.preventDefault();
                const file = item.getAsFile();
                if (file) await uploadAndInsertImage(file);
                return;
            }
        }
        // 텍스트 붙여넣기는 브라우저 기본 동작 허용 후 임시저장 스케줄
        setTimeout(() => scheduleDraftSave(), 50);
    };

    const handleEditorDrop = async (e) => {
        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        const imgFiles = Array.from(files).filter(f => f.type && f.type.startsWith('image/'));
        if (imgFiles.length === 0) return;
        e.preventDefault();
        for (const f of imgFiles) {
            await uploadAndInsertImage(f);
        }
    };

    const handleEditorDragOver = (e) => {
        if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
            e.preventDefault();
        }
    };

    const buildSnapshotCardHtml = async (rawCode) => {
        const token = localStorage.getItem('token');
        const headers = { 'Authorization': `Bearer ${token}` };
        const [priceRes, invRes] = await Promise.all([
            fetch(`/api/dashboard/stocks/${encodeURIComponent(rawCode)}/price`, { headers }).catch(() => null),
            fetch(`/api/admin/intelligence/investor-timeline?code=${encodeURIComponent(rawCode)}&days=5`, { headers }).catch(() => null)
        ]);
        let priceText = '-';
        let rateVal = 0;
        let rateText = '-';
        if (priceRes && priceRes.ok) {
            const p = await priceRes.json();
            const cp = Number(String(p.currentPrice || p.stck_prpr || 0).replace(/,/g, ''));
            const rt = Number(String(p.changeRate || p.prdy_ctrt || 0).replace(/,/g, ''));
            if (cp > 0) priceText = `${cp.toLocaleString()}원`;
            rateVal = rt;
            rateText = `${rt >= 0 ? '+' : ''}${rt.toFixed(2)}%`;
        }
        let rows = [];
        let displayName = selectedNote?.stockName || rawCode;
        let lastDt = '';
        let summary = {};
        if (invRes && invRes.ok) {
            const inv = await invRes.json();
            if (inv.stockName) displayName = inv.stockName;
            rows = Array.isArray(inv.rows) ? inv.rows.slice(-5) : [];
            summary = inv.summary || {};
            lastDt = summary.lastDate ? `기준 ${summary.lastDate}` : '';
        }

        // 5일 종가 인라인 SVG 미니 차트 생성
        let chartSvg = '';
        if (rows.length >= 2) {
            const closes = rows.map(r => Number(r.closePrice || 0));
            const minC = Math.min(...closes);
            const maxC = Math.max(...closes);
            const span = Math.max(1, maxC - minC);
            const W = 420, H = 96, padX = 28, padY = 18;
            const pts = rows.map((r, idx) => {
                const x = padX + (idx / Math.max(1, rows.length - 1)) * (W - padX * 2);
                const y = (H - padY) - ((Number(r.closePrice || 0) - minC) / span) * (H - padY * 2);
                return { x, y, label: r.label, close: Number(r.closePrice || 0) };
            });
            const isUp = closes[closes.length - 1] >= closes[0];
            const stroke = isUp ? '#f43f5e' : '#3b82f6';
            const poly = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
            const dots = pts.map(p =>
                `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${stroke}" />` +
                `<text x="${p.x.toFixed(1)}" y="${(p.y - 7).toFixed(1)}" text-anchor="middle" font-size="9" fill="#cbd5e1" font-family="monospace">${p.close.toLocaleString()}</text>` +
                `<text x="${p.x.toFixed(1)}" y="${H - 3}" text-anchor="middle" font-size="9" fill="#94a3b8" font-family="sans-serif">${p.label}</text>`
            ).join('');
            chartSvg = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:460px;display:block;margin:8px 0 10px 0;background:rgba(15,23,42,0.55);border-radius:10px;border:1px solid #334155;">` +
                `<polyline fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${poly}" />` +
                dots + `</svg>`;
        }

        const fmtSigned = (n) => {
            const v = Number(n || 0);
            return `${v > 0 ? '+' : ''}${v.toLocaleString()}`;
        };
        const clr = (n) => (Number(n || 0) > 0 ? '#fb7185' : Number(n || 0) < 0 ? '#60a5fa' : '#94a3b8');
        const trRows = rows.map(r => {
            const cr = Number(r.changeRate || 0);
            return `<tr>
                <td style="padding:4px 6px;border-top:1px solid #334155;text-align:left;color:#cbd5e1;">${r.label}</td>
                <td style="padding:4px 6px;border-top:1px solid #334155;text-align:right;font-family:monospace;">${Number(r.closePrice || 0).toLocaleString()}</td>
                <td style="padding:4px 6px;border-top:1px solid #334155;text-align:right;font-family:monospace;color:${clr(cr)};">${cr > 0 ? '+' : ''}${cr.toFixed(2)}%</td>
                <td style="padding:4px 6px;border-top:1px solid #334155;text-align:right;font-family:monospace;color:${clr(r.foreignNetBuy)};">${fmtSigned(r.foreignNetBuy)}</td>
                <td style="padding:4px 6px;border-top:1px solid #334155;text-align:right;font-family:monospace;color:${clr(r.institutionNetBuy)};">${fmtSigned(r.institutionNetBuy)}</td>
                <td style="padding:4px 6px;border-top:1px solid #334155;text-align:right;font-family:monospace;color:${clr(r.individualNetBuy)};">${fmtSigned(r.individualNetBuy)}</td>
            </tr>`;
        }).join('');

        const totalRow = rows.length ? `<tr style="font-weight:700;background:rgba(99,102,241,0.10);">
            <td style="padding:5px 6px;border-top:1px solid #475569;text-align:left;">5일 합계</td>
            <td style="padding:5px 6px;border-top:1px solid #475569;text-align:right;">-</td>
            <td style="padding:5px 6px;border-top:1px solid #475569;text-align:right;">-</td>
            <td style="padding:5px 6px;border-top:1px solid #475569;text-align:right;font-family:monospace;color:${clr(summary.cumForeignQty)};">${fmtSigned(summary.cumForeignQty)}</td>
            <td style="padding:5px 6px;border-top:1px solid #475569;text-align:right;font-family:monospace;color:${clr(summary.cumInstQty)};">${fmtSigned(summary.cumInstQty)}</td>
            <td style="padding:5px 6px;border-top:1px solid #475569;text-align:right;font-family:monospace;color:${clr(summary.cumIndivQty)};">${fmtSigned(summary.cumIndivQty)}</td>
        </tr>` : '';

        const tableHtml = rows.length ? `<table style="width:100%;max-width:460px;border-collapse:collapse;font-size:11px;margin-top:4px;">
            <thead><tr style="color:#94a3b8;font-size:10px;">
                <th style="padding:4px 6px;text-align:left;">일자</th>
                <th style="padding:4px 6px;text-align:right;">종가</th>
                <th style="padding:4px 6px;text-align:right;">등락</th>
                <th style="padding:4px 6px;text-align:right;">외인</th>
                <th style="padding:4px 6px;text-align:right;">기관</th>
                <th style="padding:4px 6px;text-align:right;">개인</th>
            </tr></thead>
            <tbody>${trRows}${totalRow}</tbody>
        </table>` : `<p style="margin:6px 0 0 0;font-size:12px;color:#94a3b8;">확정 수급 데이터 없음</p>`;

        const rateColor = rateVal > 0 ? '#fb7185' : rateVal < 0 ? '#60a5fa' : '#cbd5e1';
        return {
            displayName,
            html: `<div data-stockplus-snapshot="${rawCode}" style="border:1px solid #475569;border-radius:14px;padding:12px 14px;margin:10px 0;background:rgba(30,41,59,0.55);max-width:500px;">
                <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:6px;">
                    <strong style="font-size:14px;">📊 ${displayName} (${rawCode})</strong>
                    <span style="font-size:12px;font-family:monospace;"><b>${priceText}</b> <span style="color:${rateColor};font-weight:700;">${rateText}</span> ${lastDt ? `<span style="font-size:10px;color:#94a3b8;">${lastDt}</span>` : ''}</span>
                </div>
                ${chartSvg}
                ${tableHtml}
            </div><p><br/></p>`
        };
    };

    const insertTemplate = (type) => {
        const today = new Date().toLocaleDateString('ko-KR');
        const rawCode = (selectedNote?.refCode || '').trim();
        const stockLabel = selectedNote?.stockName ? `${selectedNote.stockName} (${rawCode})` : (rawCode || '종목명 입력');
        let html = '';
        if (type === 'trade') {
            html = `<p><strong>📌 매매일지 (${today}) - ${stockLabel}</strong></p><ul><li><b>매수/매도 구분:</b> </li><li><b>진입가 / 청산가:</b> </li><li><b>진입 근거 (차트·수급·이슈):</b> </li><li><b>손절 / 목표가 기준:</b> </li><li><b>복기 (잘한 점 / 아쉬운 점):</b> </li></ul><hr/>`;
        } else {
            html = `<p><strong>🔍 종목분석 (${today}) - ${stockLabel}</strong></p><ul><li><b>핵심 투자 포인트:</b> </li><li><b>실적 / 밸류에이션:</b> </li><li><b>수급 / 차트 위치:</b> </li><li><b>리스크 요인:</b> </li><li><b>대응 전략:</b> </li></ul><hr/>`;
        }
        insertHtmlAtCursor(html);
        showNotification(type === 'trade' ? '매매일지 템플릿이 삽입되었습니다.' : '종목분석 템플릿이 삽입되었습니다.');
    };

    const insertStockSnapshot = async () => {
        const rawCode = (selectedNote?.refCode || '').trim();
        if (!rawCode) {
            showNotification('먼저 상단에서 종목을 검색해 선택해 주세요.', 'WARNING');
            return;
        }
        // [v56.7] setIsInsertingSnapshot 리렌더링으로 인해 지운 DOM이 옛 selectedNote.content로 되살아나는 현상 방지
        const el = editorRef.current;
        const baseDomHtml = el ? el.innerHTML : (selectedNote?.content || '');
        if (el) {
            setSelectedNote(prev => prev ? { ...prev, content: baseDomHtml } : prev);
        }
        setIsInsertingSnapshot(true);
        try {
            const snap = await buildSnapshotCardHtml(rawCode);
            const tempContainer = document.createElement('div');
            tempContainer.innerHTML = baseDomHtml;
            // 기존 스냅샷 카드가 있으면 제거해 항상 최신 1개만 유지
            tempContainer.querySelectorAll('[data-stockplus-snapshot]').forEach((node) => node.remove());
            const snapTemp = document.createElement('div');
            snapTemp.innerHTML = snap.html;
            Array.from(snapTemp.childNodes).forEach((n) => tempContainer.appendChild(n));
            const finalHtml = tempContainer.innerHTML;
            if (editorRef.current) {
                editorRef.current.innerHTML = finalHtml;
            }
            setSelectedNote(prev => prev ? { ...prev, content: finalHtml } : prev);
            scheduleDraftSave();
            showNotification(`${snap.displayName} 5일 차트·수급 스냅샷이 갱신되었습니다.`);
        } catch (err) {
            console.error('Snapshot insert error:', err);
            showNotification('스냅샷 조회 중 오류가 발생했습니다.', 'ERROR');
        } finally {
            setIsInsertingSnapshot(false);
        }
    };

    const cleanupEmptyInlineTags = (root) => {
        if (!root || !root.querySelectorAll) return;
        const nodes = Array.from(root.querySelectorAll('font, span'));
        for (let i = nodes.length - 1; i >= 0; i--) {
            const node = nodes[i];
            if (!node.parentNode) continue;
            const hasMedia = node.querySelector && node.querySelector('img, br, hr, table, ul, ol');
            const hasText = (node.textContent || '').length > 0;
            if (!hasMedia && !hasText) {
                node.parentNode.removeChild(node);
            } else if (node.tagName === 'FONT' && !node.hasAttribute('color') && !node.hasAttribute('size') && !node.getAttribute('style')) {
                while (node.firstChild) node.parentNode.insertBefore(node.firstChild, node);
                node.parentNode.removeChild(node);
            }
        }
    };

    const handleSaveNote = async () => {
        // 최종 저장 전 한 번 더 싱크 + 빈 font/span 잔여 태그 정리
        if (editorRef.current) {
            cleanupEmptyInlineTags(editorRef.current);
        }
        const content = editorRef.current ? editorRef.current.innerHTML : selectedNote.content;
        
        if (!selectedNote.title || !content || content === '<br>' || content.trim() === '') {
            showNotification('제목과 내용을 모두 입력해주세요.', 'WARNING');
            return;
        }

        setIsLoading(true);
        try {
            const token = localStorage.getItem('token');
            const isNew = !selectedNote.id;
            const method = isNew ? 'POST' : 'PUT';
            const url = isNew ? getApiUrl() : getApiUrl(selectedNote.id);

            const response = await fetch(url, {
                method,
                headers: { 
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ ...selectedNote, content })
            });

            if (response.ok) {
                const savedNote = await response.json();
                if (!savedNote.createdAt) savedNote.createdAt = new Date().toISOString();
                
                if (isNew) {
                    setNotes([savedNote, ...notes]);
                    showNotification('저장되었습니다.');
                } else {
                    setNotes(prev => prev.map(n => n.id === savedNote.id ? savedNote : n));
                    showNotification('수정되었습니다.');
                }
                clearDraft(selectedNote);
                setIsEditing(false);
                setSelectedNote(savedNote);
            } else {
                showNotification('서버 저장에 실패했습니다.', 'ERROR');
            }
        } catch (error) {
            console.error('Save error:', error);
            showNotification('통신 오류가 발생했습니다.', 'ERROR');
        } finally {
            setIsLoading(false);
        }
    };

    const confirmDelete = (id) => {
        setNoteToDelete(id);
        setIsDeleteModalOpen(true);
    };

    const handleDeleteNote = async () => {
        if (!noteToDelete) return;
        try {
            const token = localStorage.getItem('token');
            const response = await fetch(getApiUrl(noteToDelete), {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (response.ok) {
                setNotes(notes.filter(n => n.id !== noteToDelete));
                if (selectedNote?.id === noteToDelete) setSelectedNote(null);
                showNotification('삭제되었습니다.');
            }
        } catch (error) {
            console.error('Delete error:', error);
        } finally {
            setIsDeleteModalOpen(false);
            setNoteToDelete(null);
        }
    };

    const createNewNote = () => {
        const base = { title: '', content: '', category: 'GENERAL', isImportant: false, refCode: '', stockName: '' };
        setSelectedNote(restoreDraftIfExists(base));
        setIsEditing(true);
    };

    const handleEditStart = () => {
        if (selectedNote) setSelectedNote(restoreDraftIfExists(selectedNote));
        setIsEditing(true);
    };

    const handleCopyForNaverBlog = async () => {
        if (!selectedNote?.id || isPublishingBlog) return;
        setIsPublishingBlog(true);
        try {
            const token = localStorage.getItem('token');
            const res = await fetch(`/api/naver-blog/draft/${selectedNote.id}`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await res.json();
            if (data.status === 'SUCCESS') {
                showNotification(data.message || '네이버 블로그 임시저장 완료!');
                window.open('https://blog.naver.com/GoBlogWrite.naver', '_blank', 'noopener,noreferrer');
            } else if (data.status === 'LOGIN_REQUIRED') {
                showNotification(data.message || '네이버 세션 쿠키를 등록해 주세요.', 'error');
                setIsBlogModalOpen(true);
            } else {
                showNotification(data.message || '임시저장에 실패했습니다.', 'error');
            }
        } catch (e) {
            console.error('Naver blog draft error:', e);
            showNotification('네이버 블로그 임시저장 요청 중 오류가 발생했습니다.', 'error');
        } finally {
            setIsPublishingBlog(false);
        }
    };

    const handleSaveNaverCookies = async () => {
        if (!nidAut.trim() || !nidSes.trim()) {
            showNotification('NID_AUT와 NID_SES 값을 모두 입력해 주세요.', 'error');
            return;
        }
        try {
            const token = localStorage.getItem('token');
            const res = await fetch('/api/naver-blog/cookies', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ nidAut: nidAut.trim(), nidSes: nidSes.trim() })
            });
            const data = await res.json();
            if (data.status === 'SUCCESS') {
                setIsBlogModalOpen(false);
                showNotification('쿠키 저장 완료! 임시저장을 다시 진행합니다...');
                await handleCopyForNaverBlog();
            } else {
                showNotification(data.message || '쿠키 저장에 실패했습니다.', 'error');
            }
        } catch (e) {
            showNotification('쿠키 저장 중 오류가 발생했습니다.', 'error');
        }
    };

    const filteredNotes = notes.filter(n => {
        const matchesSearch = n.title.toLowerCase().includes(searchTerm.toLowerCase()) || 
                             (n.content && n.content.toLowerCase().includes(searchTerm.toLowerCase()));
        const matchesCategory = filterCategory === 'ALL' || n.category === filterCategory;
        return matchesSearch && matchesCategory;
    });

    const totalPages = Math.ceil(filteredNotes.length / pageSize);
    const paginatedNotes = filteredNotes.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    const commonProps = {
        notes, categories, selectedNote, setSelectedNote, 
        onFetchDetail: handleNoteClick,
        isEditing, setIsEditing, handleSaveNote, confirmDelete, 
        searchTerm, setSearchTerm, filterCategory, setCategory,
        currentPage, setCurrentPage, totalPages, paginatedNotes,
        createNewNote, handleEditStart, editorRef, fileInputRef, execCommand, applyFontSizePx, saveEditorRange, 
        notification, notifType, isLoading,
        searchStocks, stockSearchResults, showStockSearch, setShowStockSearch, selectStock,
        isDeleteModalOpen, setIsDeleteModalOpen, handleDeleteNote, handleImageUpload,
        handleEditorPaste, handleEditorDrop, handleEditorDragOver, scheduleDraftSave, draftSavedAt,
        insertTemplate, insertStockSnapshot, isInsertingSnapshot,
        handleCopyForNaverBlog, isPublishingBlog,
        isBlogModalOpen, setIsBlogModalOpen, nidAut, setNidAut, nidSes, setNidSes, handleSaveNaverCookies
    };

    if (isMobile) {
        return <InvestmentJournalMobile {...commonProps} />;
    }

    return <InvestmentJournalDesktop {...commonProps} />;
};

export default InvestmentJournal;
