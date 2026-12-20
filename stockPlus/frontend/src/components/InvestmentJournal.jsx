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
    const fileInputRef = useRef(null);
    const isComposing = useRef(false); // [v35.60] 한글 조합 상태 추적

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

    // [v35.90] 타이핑 방해 금지 (Uncontrolled Mode)
    const execCommand = (command, value = null) => {
        if (command === 'foreColor' && value === 'var(--theme-text)') {
            // [v16.11] 엉뚱한 자주색 방지: 색상 초기화 시에는 서식 제거 활용
            document.execCommand('removeFormat', false, null);
        } else {
            document.execCommand(command, false, value);
        }
        if (editorRef.current) editorRef.current.focus();
    };

    const handleImageUpload = async (e) => {
        const file = e.target.files[0];
        if (file) {
            // [v16.14] 5MB 제한 엄격 체크
            if (file.size > 5 * 1024 * 1024) {
                alert('이미지 용량이 너무 큽니다. (최대 5MB 이하만 업로드 가능)');
                if (fileInputRef.current) fileInputRef.current.value = '';
                return;
            }
            
            // [v16.14] 데이터 유실 방지 극대화: 업로드 프로세스 진입 전 현재 에디터 내용을 상태에 '선제 고정'
            const currentHTML = editorRef.current ? editorRef.current.innerHTML : (selectedNote.content || '');
            setSelectedNote(prev => ({ ...prev, content: currentHTML }));
            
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
                    
                    // [v16.14] 상태에 선제 고정된 내용 뒤에 이미지를 결합 (이미 currentHTML에는 최신 데이터가 있음)
                    const newContent = currentHTML + imgTag;

                    setSelectedNote(prev => ({
                        ...prev,
                        content: newContent
                    }));

                    // 화면에도 즉시 반영
                    if (editorRef.current) {
                        editorRef.current.innerHTML = newContent;
                    }

                    showNotification('이미지가 삽입되었습니다.');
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
        }
    };

    const handleSaveNote = async () => {
        // 최종 저장 전 한 번 더 싱크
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
        const newNote = { title: '', content: '', category: 'GENERAL', isImportant: false, refCode: '', stockName: '' };
        setSelectedNote(newNote);
        setIsEditing(true);
    };

    const handleEditStart = () => {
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
        createNewNote, handleEditStart, editorRef, fileInputRef, execCommand, 
        notification, notifType, isLoading,
        searchStocks, stockSearchResults, showStockSearch, setShowStockSearch, selectStock,
        isDeleteModalOpen, setIsDeleteModalOpen, handleDeleteNote, handleImageUpload,
        handleCopyForNaverBlog, isPublishingBlog,
        isBlogModalOpen, setIsBlogModalOpen, nidAut, setNidAut, nidSes, setNidSes, handleSaveNaverCookies
    };

    if (isMobile) {
        return <InvestmentJournalMobile {...commonProps} />;
    }

    return <InvestmentJournalDesktop {...commonProps} />;
};

export default InvestmentJournal;
