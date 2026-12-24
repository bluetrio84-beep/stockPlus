import React, { useState, useEffect } from 'react';
import { Settings, Users, Box, Search, Plus, Edit2, Trash2, X, Save, Loader2, AlertTriangle, ChevronLeft, ChevronRight, AlertCircle, Filter, Calendar, UserCheck, UserX, Shield, UserPlus, Key, Link, Globe, Wallet, BarChart3, ChevronDown, Database, RefreshCw, Smartphone, Download } from 'lucide-react';
import { getAuthHeader } from '../api/stockApi';
import classNames from 'classnames';

const AdminSystemManagement = () => {
    const [activeTab, setActiveTab] = useState('stocks'); 
    const [stocks, setStocks] = useState([]);
    const [holidays, setHolidays] = useState([]);
    const [users, setUsers] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [searchKeyword, setSearchKeyword] = useState('');
    const [userSearchKeyword, setUserSearchKeyword] = useState('');
    const [marketFilter, setMarketFilter] = useState('ALL');
    const [totalStockCount, setTotalStockCount] = useState(0); 
    const [holidayYear, setHolidayYear] = useState(new Date().getFullYear());
    
    const isMobile = window.innerWidth < 1024;
    const pageSize = isMobile ? 10 : 50;
    const [page, setPage] = useState(0);

    // 모달 상태
    const [isModalOpen, setIsModalOpen] = useState(false); 
    const [isHolidayModalOpen, setIsHolidayModalOpen] = useState(false); 
    const [isUserModalOpen, setIsUserModalOpen] = useState(false); 
    const [errorPopup, setErrorPopup] = useState(null);
    const [isSyncingStocks, setIsSyncingStocks] = useState(false);
    const [syncResultMsg, setSyncResultMsg] = useState(null);

    const handleSyncListedStocks = async () => {
        if (isSyncingStocks) return;
        setIsSyncingStocks(true);
        setSyncResultMsg(null);
        try {
            const res = await fetch('/api/admin/stocks/sync', { method: 'POST', headers: getAuthHeader() });
            if (!res.ok) throw new Error('상장종목 동기화 실패');
            const data = await res.json();
            const preview = data.newStocks && data.newStocks.length > 0 ? ` (${data.newStocks.slice(0, 5).join(', ')}${data.newStocks.length > 5 ? ' 외' : ''})` : '';
            setSyncResultMsg(`스캔 ${Number(data.totalScanned || 0).toLocaleString()}개 · 신규 ${Number(data.insertedCount || 0).toLocaleString()}개 추가 완료${preview}`);
            fetchStocks(0);
        } catch (e) {
            setErrorPopup(e.message || '신규상장 동기화 중 오류가 발생했습니다.');
        } finally {
            setIsSyncingStocks(false);
        }
    };

    // 폼 데이터
    const [editingStock, setEditingStock] = useState(null);
    const [formData, setFormData] = useState({ stockCode: '', stockName: '', exchangeCode: 'J', marketType: 'KOSPI' });
    
    const [editingHoliday, setEditingHoliday] = useState(null);
    const [holidayFormData, setHolidayFormData] = useState({ holiday_date: '', holiday_name: '', holiday_year: new Date().getFullYear() });

    const [editingUser, setEditingUser] = useState(null);
    const [userFormData, setUserFormData] = useState({ usrId: '', usrName: '', email: '', phoneNumber: '', role: 'USER', useyn: 'Y', password: '' });

    // 삭제 확인 타겟
    const [deleteTarget, setDeleteConfirm] = useState(null); 
    const [deleteHolidayTarget, setDeleteHolidayConfirm] = useState(null);
    const [deleteUserTarget, setDeleteUserConfirm] = useState(null);

    // API 스캔 전용 상태
    const [gitUrl, setGitUrl] = useState('https://github.com/bluetrio84-beep/stockPlus.git');
    const [scannedData, setScannedData] = useState(null);
    const [expandedApi, setExpandedApi] = useState(null);
    const [expandedTable, setExpandedTable] = useState(null);
    const [activeSubTab, setActiveSubTab] = useState('apis');

    const fetchStocks = async (p = 0) => {
        try {
            setIsLoading(true);
            const offset = p * pageSize;
            const res = await fetch(`/api/admin/stocks?limit=${pageSize}&offset=${offset}&marketType=${marketFilter}`, { headers: getAuthHeader() });
            if (res.ok) { setStocks(await res.json()); setPage(p); }
        } catch (e) { console.error(e); }
        finally { setIsLoading(false); }
    };

    const fetchStockCount = async () => {
        try {
            const res = await fetch(`/api/admin/stocks/count?marketType=${marketFilter}`, { headers: getAuthHeader() });
            if (res.ok) setTotalStockCount(await res.json());
        } catch (e) {}
    };

    const fetchHolidays = async (year) => {
        try {
            setIsLoading(true);
            const res = await fetch(`/api/admin/holidays?year=${year}`, { headers: getAuthHeader() });
            if (res.ok) setHolidays(await res.json());
        } catch (e) { console.error(e); }
        finally { setIsLoading(false); }
    };

    const fetchUsers = async (keyword = '') => {
        try {
            setIsLoading(true);
            const res = await fetch(`/api/admin/users?keyword=${encodeURIComponent(keyword)}`, { headers: getAuthHeader() });
            if (res.ok) setUsers(await res.json());
        } catch (e) { console.error(e); }
        finally { setIsLoading(false); }
    };

    useEffect(() => {
        if (activeTab === 'stocks' && !searchKeyword) { fetchStocks(0); fetchStockCount(); }
        if (activeTab === 'holidays') fetchHolidays(holidayYear);
        if (activeTab === 'users' && !userSearchKeyword) fetchUsers();
    }, [activeTab, isMobile, marketFilter, holidayYear]);

    const handleSearch = async () => {
        if (!searchKeyword.trim()) { fetchStocks(0); fetchStockCount(); return; }
        try {
            setIsLoading(true);
            const res = await fetch(`/api/stocks/search?keyword=${encodeURIComponent(searchKeyword)}`, { headers: getAuthHeader() });
            if (res.ok) {
                let data = await res.json();
                if (marketFilter !== 'ALL') data = data.filter(s => s.marketType === marketFilter);
                setStocks(data);
                setTotalStockCount(data.length);
                setPage(0);
            }
        } catch (e) { console.error(e); }
        finally { setIsLoading(false); }
    };

    const handleUserSearch = () => { fetchUsers(userSearchKeyword); };

    const handleSaveStock = async () => {
        if (!formData.stockCode?.trim()) return setErrorPopup("종목 코드를 입력해주세요.");
        if (!formData.stockName?.trim()) return setErrorPopup("종목 명칭을 입력해주세요.");
        const method = editingStock ? 'PUT' : 'POST';
        try {
            const res = await fetch('/api/admin/stocks', {
                method,
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify(formData)
            });
            if (res.ok) { setIsModalOpen(false); fetchStocks(page); fetchStockCount(); }
            else { const err = await res.json(); setErrorPopup(err?.message || "오류가 발생했습니다."); }
        } catch (e) { setErrorPopup("서버 통신 오류가 발생했습니다."); }
    };

    const handleSaveHoliday = async () => {
        if (!holidayFormData.holiday_date?.trim()) return setErrorPopup("공휴일 날짜를 선택해주세요.");
        if (!holidayFormData.holiday_name?.trim()) return setErrorPopup("공휴일 명칭을 입력해주세요.");
        const method = editingHoliday ? 'PUT' : 'POST';
        try {
            const res = await fetch('/api/admin/holidays', {
                method,
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify(holidayFormData)
            });
            if (res.ok) { setIsHolidayModalOpen(false); fetchHolidays(holidayYear); }
            else { const err = await res.json(); setErrorPopup(err?.message || "오류가 발생했습니다."); }
        } catch (e) { setErrorPopup("서버 통신 오류가 발생했습니다."); }
    };

    const handleSaveUser = async () => {
        const { usrId, usrName, email, phoneNumber, password } = userFormData;
        if (!usrId?.trim()) return setErrorPopup("사용자 ID를 입력해주세요.");
        if (!usrName?.trim()) return setErrorPopup("이름을 입력해주세요.");
        if (!email?.trim()) return setErrorPopup("이메일을 입력해주세요.");
        if (!phoneNumber?.trim()) return setErrorPopup("연락처를 입력해주세요.");
        if (!editingUser && (!password || !password.trim())) return setErrorPopup("신규 사용자 등록 시 비밀번호는 필수입니다.");
        const method = editingUser ? 'PUT' : 'POST';
        try {
            const res = await fetch('/api/admin/users', {
                method,
                headers: { ...getAuthHeader(), 'Content-Type': 'application/json' },
                body: JSON.stringify(userFormData)
            });
            if (res.ok) { setIsUserModalOpen(false); fetchUsers(userSearchKeyword); }
            else { const err = await res.json(); setErrorPopup(err?.message || "오류가 발생했습니다."); }
        } catch (e) { setErrorPopup("서버 통신 오류가 발생했습니다."); }
    };

    const confirmDelete = async () => {
        if (!deleteTarget) return;
        try {
            const res = await fetch(`/api/admin/stocks/${deleteTarget.stockCode}`, { method: 'DELETE', headers: getAuthHeader() });
            if (res.ok) { setDeleteConfirm(null); fetchStocks(page); fetchStockCount(); }
        } catch (e) {}
    };

    const confirmDeleteHoliday = async () => {
        if (!deleteHolidayTarget) return;
        try {
            const res = await fetch(`/api/admin/holidays/${deleteHolidayTarget.id}`, { method: 'DELETE', headers: getAuthHeader() });
            if (res.ok) { setDeleteHolidayConfirm(null); fetchHolidays(holidayYear); }
        } catch (e) {}
    };

    const confirmDeleteUser = async () => {
        if (!deleteUserTarget) return;
        try {
            const res = await fetch(`/api/admin/users/${deleteUserTarget.usrId}`, { method: 'DELETE', headers: getAuthHeader() });
            if (res.ok) { setDeleteUserConfirm(null); fetchUsers(userSearchKeyword); }
        } catch (e) {}
    };

    const handleScanRepo = async () => {
        if (!gitUrl.trim()) return setErrorPopup("Git URL을 입력하세요.");
        try {
            setIsLoading(true);
            const res = await fetch(`/api/admin/doc/scan?gitUrl=${encodeURIComponent(gitUrl)}`, { headers: getAuthHeader() });
            if (!res.ok) throw new Error("스캔 엔진 구동 실패");
            setScannedData(await res.json());
        } catch (e) { setErrorPopup(e.message); } finally { setIsLoading(false); }
    };

    const handleDownloadDoc = async () => {
        let data = scannedData || await handleScanRepo();
        if (!data || data.status !== 'SUCCESS') return;
        try {
            const { apis, tables } = data;
            let html = `<html><head><meta charset='utf-8'><style>
                body { font-family: 'Malgun Gothic', sans-serif; padding: 20px; color: #1e293b; }
                h1 { color: #4f46e5; text-align: center; border-bottom: 2px solid #4f46e5; padding-bottom: 10px; font-size: 22pt; }
                .section-header { background: #1e293b; color: #ffffff; padding: 12px; margin-top: 40px; font-size: 16pt; text-align: center; font-weight: bold; border-radius: 8px; }
                h2 { color: #4f46e5; background: #f8fafc; padding: 8px; border-left: 5px solid #4f46e5; margin-top: 30px; font-size: 14pt; }
                table { width: 100%; border-collapse: collapse; margin-bottom: 15px; table-layout: fixed; }
                th, td { border: 1px solid #cbd5e1; padding: 8px; font-size: 9pt; text-align: left; word-wrap: break-word; }
                th { background: #f1f5f9; font-weight: bold; color: #475569; }
                .mapping-header { background: #6366f1 !important; color: white !important; }
                .table-header { background: #10b981 !important; color: white !important; }
                pre { background: #0f172a; color: #f8fafc; padding: 12px; border-radius: 5px; font-family: 'Courier New', monospace; font-size: 8pt; white-space: pre-wrap; }
                .pk-badge { color: #e11d48; font-weight: bold; }
            </style></head><body>
                <h1>StockPlus System Intelligent Specification</h1>
                <p style='text-align: right;'>Generated: ${new Date().toLocaleString()}</p>
                <div class='section-header'>SECTION I. API INTERFACE & DATA MAPPING</div>`;
            
            apis?.forEach((spec, index) => {
                html += `<div style='margin-bottom: 40px;'><h2>${index + 1}. ${spec.function} API</h2><table><tr><th style='width: 20%;'>Endpoint</th><td style='font-family: monospace; font-weight: bold; color: #4f46e5;'>${spec.url}</td></tr><tr><th>Method</th><td><b>${spec.method}</b></td></tr></table>
                <h3>▶ Data Mapping Specification</h3><table><thead><tr><th class='mapping-header' style='width: 25%;'>JSON Key</th><th class='mapping-header'>Description & Type</th><th class='mapping-header' style='width: 25%;'>DB Mapping</th></tr></thead><tbody>
                ${spec.mapping && spec.mapping.length > 0 ? 
                    spec.mapping.map(f => `<tr><td style='font-weight: bold;'>${f.key}</td><td>${f.desc} (${f.type})</td><td style='color: #6366f1; font-family: monospace;'>${f.db || f.key.replace(/([A-Z])/g, "_$1").toLowerCase()}</td></tr>`).join('') :
                    '<tr><td colspan="3" style="text-align: center;">No mapping data available</td></tr>'}
                </tbody></table><h3>▶ Request JSON Sample</h3><pre>${spec.sample || '{}'}</pre></div>`;
            });

            html += `<div class='section-header' style='page-break-before: always;'>SECTION II. DATABASE SCHEMA DESIGN</div>`;
            tables?.forEach(table => {
                html += `<div style='margin-bottom: 30px;'><h2>TABLE: ${table.table}</h2><p>용도: ${table.usage}</p><table><thead><tr><th class='table-header' style='width: 20%;'>Column</th><th class='table-header' style='width: 15%;'>Type(Size)</th><th class='table-header' style='width: 8%; text-align: center;'>PK</th><th class='table-header' style='width: 8%; text-align: center;'>Null</th><th class='table-header'>Description</th></tr></thead><tbody>
                ${table.columns && table.columns.length > 0 ? 
                    table.columns.map(col => `<tr><td style='font-weight: bold;'>${col.name}</td><td style='color: #059669;'>${col.type}${col.size !== '-' ? `(${col.size})` : ''}</td><td style='text-align: center;' class='${col.pk === 'Y' ? 'pk-badge' : ''}'>${col.pk}</td><td style='text-align: center;'>${col.null}</td><td>${col.desc || '-'}</td></tr>`).join('') :
                    '<tr><td colspan="5" style="text-align: center;">No columns extracted</td></tr>'}
                </tbody></table></div>`;
            });
            html += "</body></html>";
            const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a'); link.href = url; link.download = `StockPlus_Full_Spec_${new Date().toISOString().split('T')[0]}.doc`;
            document.body.appendChild(link); link.click(); document.body.removeChild(link);
        } catch (e) { setErrorPopup(e.message); }
    };

    return (
        <div className="flex-1 bg-[var(--theme-bg)] transition-colors duration-500 p-2 lg:p-8 overflow-hidden h-[100dvh] lg:h-full flex flex-col gap-3 lg:gap-6 relative pb-28 lg:pb-5 font-sans">
            <header className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 shrink-0 transition-colors">
                <div><h1 className="text-xl lg:text-3xl font-black text-[var(--theme-text)] tracking-tight uppercase italic flex items-center gap-2 transition-colors"><Settings className="text-[var(--theme-point)]" size={isMobile ? 22 : 32} /> 시스템 관리</h1><p className="text-slate-500 text-[10px] font-black uppercase tracking-widest mt-0.5 transition-colors">Platform Master Configuration</p></div>
                <div className="flex bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 p-1 rounded-xl shadow-lg self-stretch lg:self-auto overflow-x-auto no-scrollbar transition-colors">
                    {[
                        { id: 'stocks', name: '상장종목', icon: Box, color: 'indigo' },
                        { id: 'holidays', name: '공휴일', icon: Calendar, color: 'cyan' },
                        { id: 'users', name: '사용자', icon: Users, color: 'rose' },
                        { id: 'api', name: 'API 가이드', icon: Link, color: 'amber' },
                        { id: 'tmuxhub', name: 'tMuxHub', icon: Smartphone, color: 'emerald' }
                    ].map(tab => (
                        <button key={tab.id} onClick={() => setActiveTab(tab.id)} className={classNames("flex-1 lg:flex-none px-4 lg:px-6 py-1.5 lg:py-2 rounded-lg text-[10px] lg:text-xs font-black transition-all flex items-center justify-center gap-2 whitespace-nowrap", activeTab === tab.id ? `bg-${tab.color}-600 text-white shadow-lg` : "text-slate-500 hover:text-[var(--theme-text)]")}><tab.icon size={14} /> {tab.name}</button>
                    ))}
                </div>
            </header>

            {activeTab === 'tmuxhub' && (
                <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-4 animate-in fade-in duration-300">
                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-6 shadow-lg flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
                        <div className="flex items-start gap-4">
                            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-lg shrink-0">
                                <Smartphone className="text-white" size={28} />
                            </div>
                            <div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-xl font-black text-[var(--theme-text)]">tMuxHub</h2>
                                    <span className="px-2 py-0.5 text-[10px] font-black rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">v1.0.0 · Android APK</span>
                                </div>
                                <p className="text-xs text-slate-400 mt-1">
                                    나만의 멀티 에이전트(AGY · Codex · Claude) 모바일 음성 지시 &amp; tmux 원격 리모컨 앱
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={async () => {
                                try {
                                    const token = localStorage.getItem('token');
                                    const res = await fetch('/api/admin/tmuxhub/download', {
                                        headers: { 'Authorization': `Bearer ${token}` }
                                    });
                                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                                    const blob = await res.blob();
                                    const url = window.URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = 'tMuxHub.apk';
                                    document.body.appendChild(a);
                                    a.click();
                                    a.remove();
                                    window.URL.revokeObjectURL(url);
                                } catch (e) {
                                    setErrorPopup(`tMuxHub.apk 다운로드 실패: ${e.message}`);
                                }
                            }}
                            className="px-5 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white text-sm font-black shadow-lg flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shrink-0"
                        >
                            <Download size={18} />
                            tMuxHub.apk 다운로드
                        </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4">
                            <div className="text-[11px] font-bold text-slate-400">지원 에이전트</div>
                            <div className="text-sm font-black text-[var(--theme-text)] mt-1">AGY · Codex · Claude</div>
                            <div className="text-[11px] text-emerald-400 mt-1">Unix 소켓 브리지 연동 완료</div>
                        </div>
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4">
                            <div className="text-[11px] font-bold text-slate-400">핵심 기능</div>
                            <div className="text-sm font-black text-[var(--theme-text)] mt-1">지문 잠금 · 음성 STT · /usage</div>
                            <div className="text-[11px] text-slate-400 mt-1">원터치 퀵 명령 및 작업 중단 지원</div>
                        </div>
                        <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-xl p-4">
                            <div className="text-[11px] font-bold text-slate-400">보안 방식</div>
                            <div className="text-sm font-black text-[var(--theme-text)] mt-1">ADMIN 전용 다운로드</div>
                            <div className="text-[11px] text-slate-400 mt-1">HTTPS 443 · 전용 내장 토큰</div>
                        </div>
                    </div>

                    <div className="bg-[var(--theme-header)] border border-[var(--theme-border)] rounded-2xl p-5 space-y-2 text-xs text-slate-400">
                        <div className="text-sm font-black text-[var(--theme-text)] mb-1">📱 설치 방법</div>
                        <p>1. 위 <strong className="text-[var(--theme-text)]">[tMuxHub.apk 다운로드]</strong> 버튼을 눌러 스마트폰에 파일을 저장합니다.</p>
                        <p>2. 다운로드된 파일을 열어 <strong className="text-[var(--theme-text)]">"출처를 알 수 없는 앱 허용"</strong> 후 설치합니다.</p>
                        <p>3. 앱을 실행하고 지문 인증으로 열면 로그인 없이 바로 AGY · Codex · Claude에 지시할 수 있습니다.</p>
                    </div>
                </div>
            )}

            {activeTab === 'stocks' && (
                <div className="flex-1 min-h-0 flex flex-col gap-3 lg:gap-4 animate-in fade-in duration-300 transition-colors">
                    <div className="flex flex-col lg:flex-row gap-2 shrink-0 transition-colors">
                        <div className="flex-1 flex gap-2 transition-colors">
                            <div className="flex-1 relative transition-colors"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} /><input type="text" placeholder="종목명/코드..." value={searchKeyword} onChange={(e) => setSearchKeyword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleSearch()} className="w-full bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl pl-9 pr-4 py-2.5 text-xs lg:text-sm text-[var(--theme-text)] font-black placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 transition-colors" /></div>
                            <div className="flex items-center gap-2 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-2 lg:px-3 transition-colors"><span className="text-[10px] lg:text-xs font-black text-slate-500 uppercase tracking-tighter whitespace-nowrap transition-colors">Market</span><select value={marketFilter} onChange={(e) => setMarketFilter(e.target.value)} className="bg-transparent text-[11px] lg:text-sm text-[var(--theme-text)] focus:outline-none font-black cursor-pointer py-2 transition-colors"><option value="ALL" className="bg-[var(--theme-header)] transition-colors duration-500 text-[var(--theme-text)]">전체</option><option value="KOSPI" className="bg-[var(--theme-header)] transition-colors duration-500 text-[var(--theme-text)]">KOSPI</option><option value="KOSDAQ" className="bg-[var(--theme-header)] transition-colors duration-500 text-[var(--theme-text)]">KOSDAQ</option></select></div>
                        </div>
                        <div className="flex gap-2 transition-colors"><button onClick={handleSearch} className="flex-1 lg:flex-none bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2.5 rounded-xl font-black text-sm transition-all shadow-lg active:scale-95 transition-colors">검색</button><button onClick={handleSyncListedStocks} disabled={isSyncingStocks} className="flex-1 lg:flex-none bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white px-4 py-2.5 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition-all shadow-lg active:scale-95"><RefreshCw size={15} className={isSyncingStocks ? 'animate-spin' : ''} /> {isSyncingStocks ? '동기화중...' : '신규상장 동기화'}</button><button onClick={() => { setEditingStock(null); setFormData({ stockCode: '', stockName: '', exchangeCode: 'J', marketType: 'KOSPI' }); setIsModalOpen(true); }} className="flex-1 lg:flex-none bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2.5 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all shadow-lg active:scale-95 transition-colors"><Plus size={16} /> 신규</button></div>
                    </div>
                    {syncResultMsg && (
                        <div className="px-4 py-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 text-xs font-black flex items-center justify-between gap-2">
                            <span>{syncResultMsg}</span>
                            <button onClick={() => setSyncResultMsg(null)} className="text-slate-400 hover:text-white"><X size={14} /></button>
                        </div>
                    )}
                    <div className="flex-1 min-h-0 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl overflow-hidden flex flex-col shadow-2xl transition-colors">
                        <div className="overflow-auto custom-scrollbar flex-1 transition-colors">
                            <table className="w-full text-left border-collapse min-w-full transition-colors">
                                <thead className="bg-[var(--theme-bg)] transition-colors duration-500/50 sticky top-0 z-10 shadow-sm transition-colors"><tr className="text-[9px] lg:text-[10px] font-black text-slate-500 uppercase tracking-widest transition-colors"><th className="px-2 lg:px-6 py-3 lg:py-4">Market</th><th className="px-2 lg:px-6 py-3 lg:py-4">Code</th><th className="px-2 lg:px-6 py-3 lg:py-4">Name</th><th className="px-2 lg:px-6 py-3 lg:py-4 text-right">Acts</th></tr></thead>
                                <tbody className="divide-y divide-[var(--theme-border)]/50 transition-colors">
                                    {isLoading ? (<tr><td colSpan="4" className="py-20 text-center transition-colors"><Loader2 className="animate-spin text-indigo-500 mx-auto mb-2" /><p className="text-slate-500 text-[10px] font-black uppercase tracking-widest transition-colors">Loading...</p></td></tr>) : stocks.length > 0 ? (
                                        stocks.map(s => (<tr key={s.stockCode} className="hover:bg-indigo-600/5 transition-colors group"><td className="px-2 lg:px-6 py-2.5 lg:py-4 transition-colors"><span className={classNames("px-1.5 py-0.5 rounded text-[8px] lg:text-[10px] font-black transition-colors", s.marketType === 'KOSPI' ? "bg-rose-500/10 text-rose-600 border border-rose-500/20" : "bg-cyan-500/10 text-cyan-600 border border-cyan-500/20")}>{s.marketType || 'KOSPI'}</span></td><td className="px-2 lg:px-6 py-2.5 lg:py-4 font-mono text-[10px] lg:text-sm text-indigo-600 font-black transition-colors">{s.stockCode}</td><td className="px-2 lg:px-6 py-2.5 lg:py-4 font-black text-[var(--theme-text)] text-[11px] lg:text-sm truncate max-w-[100px] lg:max-w-none transition-colors">{s.stockName}</td><td className="px-2 lg:px-6 py-2.5 lg:py-4 text-right transition-colors"><div className="flex justify-end gap-1 transition-colors"><button onClick={() => { setEditingStock(s); setFormData({ stockCode: s.stockCode, stockName: s.stockName, exchangeCode: s.exchangeCode || 'J', marketType: s.marketType || 'KOSPI' }); setIsModalOpen(true); }} className="p-1.5 text-slate-500 hover:text-[var(--theme-text)] hover:bg-[var(--theme-bg)] rounded-lg transition-all"><Edit2 size={14} /></button><button onClick={() => setDeleteConfirm(s)} className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-600/10 rounded-lg transition-all"><Trash2 size={14} /></button></div></td></tr>))
                                    ) : (<tr><td colSpan="4" className="py-20 text-center text-slate-500 font-black italic uppercase tracking-widest text-[10px] transition-colors">No stocks found</td></tr>)}
                                </tbody>
                            </table>
                        </div>
                        {!searchKeyword && (
                            <div className="p-3 lg:p-4 border-t border-[var(--theme-border)] transition-colors duration-500 bg-[var(--theme-header)] transition-colors duration-500/80 flex items-center justify-between shrink-0 transition-colors">
                                <span className="text-[9px] font-black text-slate-500 uppercase tracking-tighter transition-colors">P.{page+1} ({isMobile ? '10':'50'}) / <span className="text-indigo-600 font-mono font-black transition-colors">{marketFilter}: {totalStockCount.toLocaleString()}개</span></span>
                                <div className="flex gap-1.5 transition-colors">
                                    <button disabled={page === 0 || isLoading} onClick={() => fetchStocks(page - 1)} className="p-1.5 bg-[var(--theme-bg)] rounded-lg text-slate-500 hover:text-[var(--theme-text)] border border-[var(--theme-border)] disabled:opacity-30 transition-colors"><ChevronLeft size={16} /></button>
                                    <button disabled={stocks.length < pageSize || isLoading} onClick={() => fetchStocks(page + 1)} className="p-1.5 bg-[var(--theme-bg)] rounded-lg text-slate-500 hover:text-[var(--theme-text)] border border-[var(--theme-border)] disabled:opacity-30 transition-colors"><ChevronRight size={16} /></button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {activeTab === 'holidays' && (
                <div className="flex-1 min-h-0 flex flex-col gap-3 lg:gap-4 animate-in slide-in-from-bottom-2 duration-300 transition-colors">
                    <div className="flex justify-end items-center gap-2 shrink-0 transition-colors">
                        <div className="flex items-center gap-2 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-2 lg:px-3 transition-colors"><span className="text-[10px] lg:text-xs font-black text-slate-500 uppercase tracking-tighter whitespace-nowrap transition-colors">Year</span><select value={holidayYear} onChange={(e) => setHolidayYear(parseInt(e.target.value))} className="bg-transparent text-[11px] lg:text-sm text-[var(--theme-text)] focus:outline-none font-black cursor-pointer py-2 min-w-[60px] lg:min-w-[80px] transition-colors">{[2026, 2027, 2028, 2029, 2030].map(y => <option key={y} value={y} className="bg-[var(--theme-header)] transition-colors duration-500 text-[var(--theme-text)]">{y}년</option>)}</select></div>
                        <button onClick={() => { setEditingHoliday(null); setHolidayFormData({ holiday_date: '', holiday_name: '', holiday_year: holidayYear }); setIsHolidayModalOpen(true); }} className="bg-cyan-600 hover:bg-cyan-500 text-white px-4 py-2.5 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all shadow-lg active:scale-95 transition-colors"><Plus size={16} /> 신규 등록</button>
                    </div>
                    <div className="flex-1 min-h-0 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl overflow-hidden flex flex-col shadow-2xl transition-colors">
                        <div className="overflow-auto custom-scrollbar flex-1 transition-colors">
                            <table className="w-full text-left border-collapse min-w-full transition-colors">
                                <thead className="bg-[var(--theme-bg)] transition-colors duration-500/50 sticky top-0 z-10 shadow-sm transition-colors"><tr className="text-[9px] lg:text-[10px] font-black text-slate-500 uppercase tracking-widest transition-colors"><th className="px-4 lg:px-6 py-3 lg:py-4">Date</th><th className="px-4 lg:px-6 py-3 lg:py-4">Name</th><th className="px-4 lg:px-6 py-3 lg:py-4 text-right">Acts</th></tr></thead>
                                <tbody className="divide-y divide-[var(--theme-border)]/50 transition-colors">
                                    {isLoading ? (<tr><td colSpan="3" className="py-20 text-center transition-colors"><Loader2 className="animate-spin text-cyan-500 mx-auto mb-2" /></td></tr>) : holidays.length > 0 ? (
                                        holidays.map(h => (<tr key={h.id} className="hover:bg-cyan-600/5 transition-colors group"><td className="px-4 lg:px-6 py-3 lg:py-4 font-mono text-xs lg:text-sm text-cyan-600 font-black transition-colors">{h.holiday_date}</td><td className="px-4 lg:px-6 py-3 lg:py-4 font-black text-[var(--theme-text)] text-xs lg:text-sm transition-colors">{h.holiday_name}</td><td className="px-4 lg:px-6 py-3 lg:py-4 text-right transition-colors"><div className="flex justify-end gap-1 transition-colors"><button onClick={() => { setEditingHoliday(h); setHolidayFormData({ id: h.id, holiday_date: h.holiday_date, holiday_name: h.holiday_name, holiday_year: h.holiday_year }); setIsHolidayModalOpen(true); }} className="p-1.5 text-slate-500 hover:text-[var(--theme-text)] hover:bg-[var(--theme-bg)] rounded-lg transition-all"><Edit2 size={14} /></button><button onClick={() => setDeleteHolidayConfirm(h)} className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-600/10 rounded-lg transition-all"><Trash2 size={14} /></button></div></td></tr>))
                                    ) : (<tr><td colSpan="3" className="py-20 text-center text-slate-500 font-black italic uppercase tracking-widest text-[10px] transition-colors">No holidays found</td></tr>)}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'users' && (
                <div className="flex-1 min-h-0 flex flex-col gap-3 lg:gap-4 animate-in fade-in duration-300 transition-colors">
                    <div className="flex flex-col lg:flex-row gap-2 shrink-0 px-1 transition-colors">
                        <div className="flex-1 flex gap-2 transition-colors">
                            <div className="flex-1 relative transition-colors"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} /><input type="text" placeholder="사용자 ID/이름 검색..." value={userSearchKeyword} onChange={(e) => setUserSearchKeyword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleUserSearch()} className="w-full bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl pl-9 pr-4 py-2.5 text-xs lg:text-sm text-[var(--theme-text)] font-black placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-rose-500/50 transition-colors" /></div>
                            <button onClick={handleUserSearch} className="bg-rose-600 hover:bg-rose-500 text-white px-4 py-2.5 rounded-xl font-black text-xs transition-all shadow-lg active:scale-95 transition-colors">검색</button>
                        </div>
                        <button onClick={() => { setEditingUser(null); setUserFormData({ usrId: '', usrName: '', email: '', phoneNumber: '', role: 'USER', useyn: 'Y', password: '' }); setIsUserModalOpen(true); }} className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2.5 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all shadow-lg active:scale-95 transition-colors"><UserPlus size={16} /> 신규 사용자</button>
                    </div>
                    <div className="flex-1 min-h-0 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl overflow-hidden flex flex-col shadow-2xl transition-colors">
                        <div className="overflow-auto custom-scrollbar flex-1 transition-colors">
                            <table className="w-full text-left border-collapse min-w-full transition-colors">
                                <thead className="bg-[var(--theme-bg)] transition-colors duration-500/50 sticky top-0 z-10 shadow-sm transition-colors"><tr className="text-[9px] lg:text-[10px] font-black text-slate-500 uppercase tracking-widest transition-colors"><th className="px-2 lg:px-6 py-3 lg:py-4 transition-colors">User Info</th><th className="px-2 lg:px-6 py-3 lg:py-4 text-center transition-colors">Role</th><th className="px-2 lg:px-6 py-3 lg:py-4 text-center transition-colors">Status</th><th className="px-2 lg:px-6 py-3 lg:py-4 text-right transition-colors">Acts</th></tr></thead>
                                <tbody className="divide-y divide-[var(--theme-border)]/50 transition-colors">
                                    {isLoading ? (<tr><td colSpan="4" className="py-20 text-center transition-colors"><Loader2 className="animate-spin text-rose-500 mx-auto mb-2" /></td></tr>) : users.length > 0 ? (
                                        users.map(u => (<tr key={u.usrId} className="hover:bg-rose-600/5 transition-colors group"><td className="px-2 lg:px-6 py-2.5 lg:py-4 transition-colors"><div className="flex flex-col transition-colors"><span className="text-[var(--theme-text)] font-black text-[11px] lg:text-sm transition-colors">{u.usrName}</span><span className="text-slate-500 font-mono text-[9px] lg:text-[10px] font-bold transition-colors">{u.usrId}</span></div></td><td className="px-2 lg:px-6 py-2.5 lg:py-4 text-center transition-colors"><div className="flex items-center justify-center gap-1.5 transition-colors"><Shield size={12} className={u.role === 'ADMIN' ? 'text-amber-600' : 'text-slate-500'} /><span className={classNames("text-[10px] font-black uppercase tracking-tighter transition-colors", u.role === 'ADMIN' ? "text-amber-600" : "text-slate-500")}>{u.role}</span></div></td><td className="px-2 lg:px-6 py-2.5 lg:py-4 text-center transition-colors"><div className="flex justify-center transition-colors"><span className={classNames("px-2 py-0.5 rounded-full text-[9px] font-black flex items-center gap-1 w-fit transition-colors", u.useyn === 'Y' ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20" : "bg-rose-500/10 text-rose-600 border border-rose-500/20")}>{u.useyn === 'Y' ? <UserCheck size={10} /> : <UserX size={10} />}{u.useyn === 'Y' ? 'ACTIVE' : 'BLOCKED'}</span></div></td><td className="px-2 lg:px-6 py-2.5 lg:py-4 text-right transition-colors"><div className="flex justify-end gap-1 transition-colors"><button onClick={() => { setEditingUser(u); setUserFormData({ usrId: u.usrId, usrName: u.usrName, email: u.email, phoneNumber: u.phoneNumber, role: u.role || 'USER', useyn: u.useyn || 'Y', password: '' }); setIsUserModalOpen(true); }} className="p-1.5 text-slate-500 hover:text-[var(--theme-text)] hover:bg-[var(--theme-bg)] rounded-lg transition-all"><Edit2 size={14} /></button><button onClick={() => setDeleteUserConfirm(u)} className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-600/10 rounded-lg transition-all"><Trash2 size={14} /></button></div></td></tr>))
                                    ) : (<tr><td colSpan="4" className="py-20 text-center text-slate-500 font-black italic uppercase tracking-widest text-[10px] transition-colors">No users found</td></tr>)}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'api' && (
                <div className="flex-1 min-h-0 flex flex-col gap-4 animate-in fade-in duration-300 overflow-hidden transition-colors">
                    <div className="bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-3xl p-6 shadow-2xl shrink-0 flex flex-col lg:flex-row items-center gap-6 transition-colors">
                        <div className="w-16 h-16 rounded-2xl bg-amber-500/10 flex items-center justify-center border border-amber-500/20 transition-colors"><Link className="text-amber-600" size={32} /></div>
                        <div className="flex-1 w-full space-y-3 transition-colors">
                            <h3 className="text-[var(--theme-text)] font-black text-lg uppercase italic tracking-tighter transition-colors">Ultimate Spec Engine (Python AI)</h3>
                            <div className="relative group transition-colors">
                                <Shield className="absolute left-4 top-1/2 -translate-y-1/2 text-amber-600/50" size={16} />
                                <input type="password" value={gitUrl} onChange={(e) => setGitUrl(e.target.value)} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl pl-12 pr-4 py-3 text-xs text-[var(--theme-text)] font-black focus:ring-2 focus:ring-amber-500/50 transition-all font-mono transition-colors" placeholder="Enter Protected Git URL" />
                            </div>
                        </div>
                        <div className="flex gap-2 shrink-0 transition-colors">
                            <button onClick={handleScanRepo} disabled={isLoading} className="px-6 py-3 bg-[var(--theme-bg)] hover:bg-[var(--theme-header)] text-amber-600 font-black rounded-xl transition-all shadow-lg flex items-center gap-2 disabled:opacity-50 border border-[var(--theme-border)] transition-colors">{isLoading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} 스캔 시작</button>
                            <button onClick={handleDownloadDoc} disabled={isLoading || !scannedData} className="px-6 py-3 bg-amber-600 hover:bg-amber-500 text-white font-black rounded-xl transition-all shadow-lg shadow-amber-600/20 active:scale-95 flex items-center gap-2 disabled:opacity-50 transition-colors"><Save size={16} /> 다운로드</button>
                        </div>
                    </div>

                    <div className="flex bg-[var(--theme-bg)] transition-colors duration-500/50 border border-[var(--theme-border)] transition-colors duration-500 p-1 rounded-2xl w-fit shrink-0 transition-colors">
                        <button onClick={() => setActiveSubTab('apis')} className={classNames("px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all transition-colors", activeSubTab === 'apis' ? "bg-amber-600 text-white shadow-lg shadow-amber-600/20" : "text-slate-500 hover:text-[var(--theme-text)]")}>API Interface</button>
                        <button onClick={() => setActiveSubTab('tables')} className={classNames("px-6 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all transition-colors", activeSubTab === 'tables' ? "bg-emerald-600 text-white shadow-lg shadow-emerald-600/20" : "text-slate-500 hover:text-[var(--theme-text)]")}>Database Schema</button>
                    </div>

                    <div className="flex-1 min-h-0 bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-3xl overflow-hidden flex flex-col shadow-2xl transition-colors">
                        <div className="p-4 bg-[var(--theme-bg)] transition-colors duration-500/50 border-b border-[var(--theme-border)] transition-colors duration-500 flex justify-between items-center shrink-0 transition-colors">
                            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest transition-colors">
                                {activeSubTab === 'apis' ? `Analysis Results: ${scannedData?.total_apis || 0} APIs` : `Database Inventory: ${scannedData?.total_tables || 0} Tables`}
                            </span>
                        </div>
                        <div className="flex-1 overflow-auto custom-scrollbar p-4 space-y-3 transition-colors">
                            {activeSubTab === 'apis' ? (
                                scannedData?.apis?.map((spec, idx) => (
                                    <div key={idx} className="bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl overflow-hidden group transition-colors">
                                        <button onClick={() => setExpandedApi(expandedApi === idx ? null : idx)} className="w-full px-5 py-4 flex items-center justify-between text-[var(--theme-text)] hover:bg-[var(--theme-point)]/5 transition-all font-black transition-colors">
                                            <div className="flex items-center gap-4 transition-colors">
                                                <span className={classNames("px-2 py-0.5 rounded text-[9px] w-12 text-center transition-colors", spec.method === 'POST' ? "bg-rose-500/10 text-rose-600" : "bg-cyan-500/10 text-cyan-600")}>{spec.method}</span>
                                                <span className="text-sm font-mono transition-colors">{spec.url}</span>
                                                <span className="text-[10px] text-slate-500 hidden lg:inline transition-colors">({spec.function})</span>
                                            </div>
                                            <ChevronDown size={16} className={classNames("text-slate-500 transition-transform", expandedApi === idx && "rotate-180")} />
                                        </button>
                                        {expandedApi === idx && (
                                            <div className="px-5 pb-5 pt-2 border-t border-[var(--theme-border)] transition-colors duration-500/50 grid grid-cols-1 lg:grid-cols-2 gap-4 animate-in slide-in-from-top-2 transition-colors">
                                                <div className="space-y-2 transition-colors">
                                                    <h4 className="text-[10px] font-black text-indigo-600 uppercase tracking-widest transition-colors">▶ Data Mapping Spec</h4>
                                                    <table className="w-full text-left text-[10px] border-collapse bg-[var(--theme-header)] transition-colors duration-500/50 rounded-xl overflow-hidden transition-colors">
                                                        <thead><tr className="bg-[var(--theme-bg)] text-slate-500 uppercase transition-colors"><th className="px-3 py-2">Field</th><th className="px-3 py-2">Mapping & Desc</th></tr></thead>
                                                        <tbody className="divide-y divide-[var(--theme-border)]/50 transition-colors">
                                                            {spec.mapping?.map(f => (
                                                                <tr key={f.key} className="transition-colors"><td className="px-3 py-2 font-mono text-[var(--theme-text)] font-black transition-colors">{f.key}</td><td className="px-3 py-2 text-slate-500 font-bold transition-colors">{f.desc} ({f.type})</td></tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                                <div className="space-y-2 transition-colors">
                                                    <h4 className="text-[10px] font-black text-amber-600 uppercase tracking-widest transition-colors">▶ JSON Sample</h4>
                                                    <pre className="bg-[var(--theme-bg)] transition-colors duration-500 p-4 rounded-xl border border-[var(--theme-border)] transition-colors duration-500 text-[10px] font-mono text-emerald-600 font-black overflow-x-auto transition-colors shadow-inner">{spec.sample || '{}'}</pre>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ))
                            ) : (
                                scannedData?.tables?.map((table, idx) => (
                                    <div key={idx} className="bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-2xl overflow-hidden group transition-colors">
                                        <button onClick={() => setExpandedTable(expandedTable === idx ? null : idx)} className="w-full px-5 py-4 flex items-center justify-between text-[var(--theme-text)] hover:bg-[var(--theme-point)]/5 transition-all font-black transition-colors">
                                            <div className="flex items-center gap-4 transition-colors">
                                                <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 transition-colors"><Database size={14} /></div>
                                                <span className="text-sm font-mono uppercase transition-colors">{table.table}</span>
                                                <span className="text-[10px] text-slate-500 hidden lg:inline transition-colors">{table.usage}</span>
                                            </div>
                                            <ChevronDown size={16} className={classNames("text-slate-500 transition-transform", expandedTable === idx && "rotate-180")} />
                                        </button>
                                        {expandedTable === idx && (
                                            <div className="px-5 pb-5 pt-2 border-t border-[var(--theme-border)] transition-colors duration-500/50 animate-in slide-in-from-top-2 transition-colors">
                                                <div className="space-y-2 transition-colors">
                                                    <h4 className="text-[10px] font-black text-emerald-600 uppercase tracking-widest transition-colors">▶ Database Schema Spec</h4>
                                                    <div className="overflow-x-auto transition-colors">
                                                        <table className="w-full text-left text-[10px] border-collapse bg-[var(--theme-header)] transition-colors duration-500/50 rounded-xl overflow-hidden min-w-[600px] transition-colors">
                                                            <thead><tr className="bg-[var(--theme-bg)] text-slate-500 uppercase transition-colors"><th className="px-3 py-2 w-[25%]">Column</th><th className="px-3 py-2 w-[20%]">Type(Size)</th><th className="px-3 py-2 w-[8%] text-center">PK</th><th className="px-3 py-2 w-[8%] text-center">Null</th><th className="px-3 py-2">Description</th></tr></thead>
                                                            <tbody className="divide-y divide-[var(--theme-border)]/50 transition-colors">
                                                                {table.columns?.map(col => (
                                                                    <tr key={col.name} className="hover:bg-[var(--theme-point)]/5 transition-colors">
                                                                        <td className="px-3 py-2 font-mono text-[var(--theme-text)] font-black transition-colors">{col.name}</td>
                                                                        <td className="px-3 py-2 text-emerald-600 font-bold transition-colors">{col.type}{col.size !== '-' ? `(${col.size})` : ''}</td>
                                                                        <td className="px-3 py-2 text-center transition-colors">{col.pk === 'Y' ? <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-600 font-black text-[8px] border border-rose-500/20 shadow-sm transition-colors">PK</span> : <span className="text-slate-400 font-bold transition-colors">-</span>}</td>
                                                                        <td className="px-3 py-2 text-center transition-colors"><span className={classNames("text-[9px] font-black transition-colors", col.null === 'Y' ? "text-slate-500" : "text-amber-600")}>{col.null === 'Y' ? 'YES' : 'N-NULL'}</span></td>
                                                                        <td className="px-3 py-2 text-slate-500 font-black italic text-[9px] transition-colors">{col.desc}</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* 모달 공통 스타일 수술 (상장종목, 사용자, 공휴일, 에러팝업) */}
            {isModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200 transition-colors">
                    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setIsModalOpen(false)}></div>
                    <div className="relative w-full max-w-md bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-3xl shadow-2xl overflow-hidden transition-colors">
                        <div className="p-5 lg:p-6 border-b border-[var(--theme-border)] transition-colors duration-500 bg-[var(--theme-header)] transition-colors duration-500 flex justify-between items-center text-[var(--theme-text)] transition-colors"><h3 className="text-base font-black uppercase italic transition-colors">{editingStock ? '종목 수정' : '신규 종목'}</h3><button onClick={() => setIsModalOpen(false)} className="p-1 hover:bg-[var(--theme-bg)] rounded-full transition-colors"><X size={20}/></button></div>
                        <div className="p-6 lg:p-8 space-y-4 transition-colors">
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest transition-colors">Code <span className="text-rose-600 transition-colors">*</span></label><input type="text" value={formData.stockCode} readOnly={!!editingStock} onChange={(e) => setFormData({...formData, stockCode: e.target.value})} className={classNames("w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-mono font-black shadow-inner transition-colors", editingStock && "opacity-50")} /></div>
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest transition-colors">Name <span className="text-rose-600 transition-colors">*</span></label><input type="text" value={formData.stockName} onChange={(e) => setFormData({...formData, stockName: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner transition-colors" /></div>
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest transition-colors">Market</label><select value={formData.marketType} onChange={(e) => setFormData({...formData, marketType: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner focus:outline-none transition-colors"><option value="KOSPI" className="bg-[var(--theme-header)] transition-colors duration-500 text-[var(--theme-text)]">KOSPI</option><option value="KOSDAQ" className="bg-[var(--theme-header)] transition-colors duration-500 text-[var(--theme-text)]">KOSDAQ</option></select></div>
                        </div>
                        <div className="p-5 bg-[var(--theme-header)] transition-colors duration-500 flex gap-3 transition-colors"><button onClick={() => setIsModalOpen(false)} className="flex-1 py-2.5 bg-[var(--theme-bg)] text-slate-500 font-black rounded-xl text-xs border border-[var(--theme-border)] transition-colors">취소</button><button onClick={handleSaveStock} className="flex-1 py-2.5 bg-indigo-600 text-white font-black rounded-xl text-xs shadow-lg transition-colors">저장</button></div>
                    </div>
                </div>
            )}

            {isUserModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200 transition-colors">
                    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setIsUserModalOpen(false)}></div>
                    <div className="relative w-full max-w-md bg-[var(--theme-header)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-3xl shadow-2xl overflow-hidden transition-colors">
                        <div className="p-5 lg:p-6 border-b border-[var(--theme-border)] transition-colors duration-500 bg-[var(--theme-header)] transition-colors duration-500 flex justify-between items-center text-[var(--theme-text)] transition-colors"><h3 className="text-base font-black uppercase italic transition-colors">{editingUser ? '사용자 정보 수정' : '신규 사용자 등록'}</h3><button onClick={() => setIsUserModalOpen(false)} className="p-1 hover:bg-[var(--theme-bg)] rounded-full transition-colors"><X size={20}/></button></div>
                        <div className="p-6 lg:p-8 space-y-4 max-h-[70vh] overflow-y-auto custom-scrollbar transition-colors">
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-1 transition-colors">ID (User Account) <span className="text-rose-600 transition-colors">*</span></label><input type="text" value={userFormData.usrId} readOnly={!!editingUser} onChange={(e) => setUserFormData({...userFormData, usrId: e.target.value})} className={classNames("w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-mono font-black shadow-inner transition-colors", editingUser && "opacity-50")} placeholder="사용자 아이디" /></div>
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase flex items-center gap-2 tracking-widest transition-colors"><Key size={10} /> {editingUser ? '비밀번호 변경 (필요시)' : '비밀번호'} {!editingUser && <span className="text-rose-600 transition-colors">*</span>}</label><input type="password" value={userFormData.password} onChange={(e) => setUserFormData({...userFormData, password: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner transition-colors" placeholder={editingUser ? "변경하지 않으려면 비워두세요" : "비밀번호 입력"} /></div>
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest transition-colors">이름 (Full Name) <span className="text-rose-600 transition-colors">*</span></label><input type="text" value={userFormData.usrName} onChange={(e) => setUserFormData({...userFormData, usrName: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner transition-colors" /></div>
                            <div className="grid grid-cols-2 gap-4 transition-colors">
                                <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase transition-colors">권한</label><select value={userFormData.role} onChange={(e) => setUserFormData({...userFormData, role: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner focus:outline-none transition-colors"><option value="USER" className="text-[var(--theme-text)]">USER</option><option value="ADMIN" className="text-[var(--theme-text)]">ADMIN</option></select></div>
                                <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase transition-colors">상태</label><select value={userFormData.useyn} onChange={(e) => setUserFormData({...userFormData, useyn: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner focus:outline-none transition-colors"><option value="Y" className="text-[var(--theme-text)]">ACTIVE</option><option value="N" className="text-[var(--theme-text)]">BLOCKED</option></select></div>
                            </div>
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase transition-colors">이메일 <span className="text-rose-600 transition-colors">*</span></label><input type="email" value={userFormData.email} onChange={(e) => setUserFormData({...userFormData, email: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner transition-colors" /></div>
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase transition-colors">연락처 <span className="text-rose-600 transition-colors">*</span></label><input type="text" value={userFormData.phoneNumber} onChange={(e) => setUserFormData({...userFormData, phoneNumber: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner transition-colors" /></div>
                        </div>
                        <div className="p-5 bg-[var(--theme-header)] transition-colors duration-500 flex gap-3 transition-colors"><button onClick={() => setIsUserModalOpen(false)} className="flex-1 py-2.5 bg-[var(--theme-bg)] text-slate-500 font-black rounded-xl text-xs border border-[var(--theme-border)] transition-colors">취소</button><button onClick={handleSaveUser} className="flex-1 py-2.5 bg-rose-600 text-white font-black rounded-xl text-xs shadow-lg transition-colors">저장</button></div>
                    </div>
                </div>
            )}

            {isHolidayModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200 transition-colors">
                    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setIsHolidayModalOpen(false)}></div>
                    <div className="relative w-full max-w-md bg-[var(--theme-header)] transition-colors duration-500 border border-cyan-500/30 rounded-3xl shadow-2xl overflow-hidden transition-colors">
                        <div className="p-5 lg:p-6 border-b border-[var(--theme-border)] transition-colors duration-500 bg-[var(--theme-header)] transition-colors duration-500 flex justify-between items-center text-[var(--theme-text)] transition-colors"><h3 className="text-base font-black uppercase italic text-cyan-600 transition-colors">{editingHoliday ? '공휴일 수정' : '공휴일 등록'}</h3><button onClick={() => setIsHolidayModalOpen(false)} className="p-1 hover:bg-[var(--theme-bg)] rounded-full transition-colors"><X size={20}/></button></div>
                        <div className="p-6 lg:p-8 space-y-4 transition-colors">
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest transition-colors">날짜 선택 <span className="text-rose-600 transition-colors">*</span></label><div className="relative transition-colors"><Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-cyan-600 pointer-events-none transition-colors" size={16} /><input type="date" value={holidayFormData.holiday_date} onClick={(e) => e.target.showPicker && e.target.showPicker()} onChange={(e) => { const date = e.target.value; setHolidayFormData({...holidayFormData, holiday_date: date, holiday_year: new Date(date).getFullYear()}); }} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl pl-10 pr-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner focus:ring-2 focus:ring-cyan-500 transition-colors" /></div></div>
                            <div className="space-y-1.5 transition-colors"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest transition-colors">공휴일 명칭 <span className="text-rose-600 transition-colors">*</span></label><input type="text" value={holidayFormData.holiday_name} onChange={(e) => setHolidayFormData({...holidayFormData, holiday_name: e.target.value})} className="w-full bg-[var(--theme-bg)] transition-colors duration-500 border border-[var(--theme-border)] transition-colors duration-500 rounded-xl px-4 py-2.5 text-sm text-[var(--theme-text)] font-black shadow-inner focus:ring-2 focus:ring-cyan-500 transition-colors" placeholder="예: 삼일절" /></div>
                        </div>
                        <div className="p-5 bg-[var(--theme-header)] transition-colors duration-500 flex gap-3 transition-colors"><button onClick={() => setIsHolidayModalOpen(false)} className="flex-1 py-2.5 bg-[var(--theme-bg)] text-slate-500 font-black rounded-xl text-xs border border-[var(--theme-border)] transition-colors">취소</button><button onClick={handleSaveHoliday} className="flex-1 py-2.5 bg-cyan-600 text-white font-black rounded-xl text-xs shadow-lg transition-colors">{editingHoliday ? '수정완료' : '등록하기'}</button></div>
                    </div>
                </div>
            )}

            {(deleteTarget || deleteHolidayTarget || deleteUserTarget) && (
                <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 animate-in fade-in duration-200 transition-colors">
                    <div className="fixed inset-0 bg-black/90 backdrop-blur-sm" onClick={() => { setDeleteConfirm(null); setDeleteHolidayConfirm(null); setDeleteUserConfirm(null); }}></div>
                    <div className="relative w-full max-w-sm bg-[var(--theme-header)] transition-colors duration-500 border border-rose-500/30 rounded-3xl shadow-2xl p-6 flex flex-col items-center text-center gap-4 animate-in zoom-in-95 duration-200 transition-colors"><div className="w-12 h-12 rounded-full bg-rose-500/10 flex items-center justify-center transition-colors"><AlertCircle className="text-rose-600" size={24} /></div><div><h3 className="text-lg font-black text-[var(--theme-text)] mb-1 transition-colors">삭제 확인</h3><p className="text-slate-500 text-xs font-bold transition-colors">정말 삭제하시겠습니까?</p></div><div className="flex gap-2 w-full mt-2 transition-colors"><button onClick={() => { setDeleteConfirm(null); setDeleteHolidayConfirm(null); setDeleteUserConfirm(null); }} className="flex-1 py-2.5 bg-[var(--theme-bg)] text-slate-500 font-black rounded-xl text-xs border border-[var(--theme-border)] transition-colors">아니오</button><button onClick={deleteTarget ? confirmDelete : (deleteHolidayTarget ? confirmDeleteHoliday : confirmDeleteUser)} className="flex-1 py-2.5 bg-rose-600 text-white font-black rounded-xl text-xs transition-colors">삭제</button></div></div>
                </div>
            )}

            {errorPopup && (
                <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 animate-in fade-in duration-200 transition-colors">
                    <div className="fixed inset-0 bg-black/90 backdrop-blur-sm" onClick={() => setErrorPopup(null)}></div>
                    <div className="relative w-full max-w-sm bg-[var(--theme-header)] transition-colors duration-500 border border-rose-500/30 rounded-3xl shadow-2xl p-6 flex flex-col items-center text-center gap-4 animate-in zoom-in-95 duration-200 transition-colors">
                        <div className="w-16 h-16 rounded-full bg-rose-500/10 flex items-center justify-center animate-bounce-slow transition-colors"><AlertTriangle className="text-rose-600" size={32} /></div>
                        <div className="transition-colors">
                            <h3 className="text-lg font-black text-[var(--theme-text)] mb-1 uppercase tracking-tight transition-colors">Warning</h3>
                            <p className="text-slate-500 text-sm font-black leading-relaxed whitespace-pre-wrap transition-colors">{errorPopup}</p>
                        </div>
                        <button onClick={() => setErrorPopup(null)} className="w-full py-3 bg-rose-600 text-white font-black rounded-xl text-xs shadow-lg transition-all hover:bg-rose-500 active:scale-95 transition-colors">확인했습니다</button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default AdminSystemManagement;
