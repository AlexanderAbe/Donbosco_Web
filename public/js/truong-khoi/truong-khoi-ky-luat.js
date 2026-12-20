(() => {
    const page = document.querySelector('.tk-class-page');
    const search = document.getElementById('score-search');
    const clearSearchButton = document.getElementById('score-search-clear');
    const classFilter = document.getElementById('class-filter');
    const saveStatus = document.getElementById('score-save-status');
    const saveStatusText = document.getElementById('score-save-status-text');
    const exportButton = document.getElementById('score-export');
    const rows = [...document.querySelectorAll('[data-score-row]')];
    const inputs = [...document.querySelectorAll('.discipline-score-input')];
    const empty = document.getElementById('score-no-results');
    const scoreTableScroll = document.querySelector('.score-table-scroll');
    if (!page || !search || !clearSearchButton || !classFilter || !exportButton
        || !saveStatus || !saveStatusText || !empty || !scoreTableScroll) return;

    const normalize = value => String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('vi')
        .trim()
        .replace(/\s+/g, ' ');
    const setStatus = (message, state) => {
        saveStatusText.textContent = message;
        saveStatus.dataset.state = state;
    };
    const pendingSaves = new Map();
    const saveTimers = new Map();
    const socket = io();
    let lockManager;
    const updateInputAvailability = () => {
        inputs.forEach(input => {
            input.disabled = !lockManager?.ready || lockManager.isRemoteLocked(input);
            input.readOnly = lockManager?.isPending(input) || false;
        });
    };
    lockManager = window.createDisciplineCellLockManager({
        socket,
        inputs,
        yearId: page.dataset.yearId,
        onStateChange: updateInputAvailability,
        onError: message => setStatus(message, 'error')
    });
    updateInputAvailability();

    const updateStickyColumnShadow = () => {
        scoreTableScroll.classList.toggle('has-horizontal-scroll', scoreTableScroll.scrollLeft > 4);
    };
    scoreTableScroll.addEventListener('scroll', updateStickyColumnShadow, { passive: true });
    updateStickyColumnShadow();

    const refreshAverages = () => {
        rows.forEach(row => {
            const scores = [...row.querySelectorAll('.discipline-score-input')]
                .map(input => input.value.trim())
                .filter(value => value !== '')
                .map(Number)
                .filter(score => Number.isFinite(score) && score >= 0 && score <= 10);
            const average = scores.length
                ? scores.reduce((total, score) => total + score, 0) / scores.length
                : null;
            const averageCell = row.querySelector('[data-score-average]');
            averageCell.textContent = average === null ? '—' : average.toFixed(2);
            averageCell.classList.toggle('is-low', average !== null && Number(average.toFixed(2)) < 5);
            averageCell.classList.toggle('is-empty', average === null);

            row.querySelectorAll('.discipline-score-input').forEach(input => {
                input.classList.toggle('is-low', input.value.trim() !== '' && Number(input.value) < 5);
            });
        });
    };

    const formatScore = input => {
        const value = input.value.trim();
        if (!value || input.validity.badInput) return;
        const score = Number(value);
        if (!Number.isFinite(score) || score < 0 || score > 10) return;
        input.value = (Math.round((score + Number.EPSILON) * 100) / 100).toFixed(2);
    };

    const visibleInputsInColumn = input => {
        const month = input.dataset.disciplineMonth;
        return inputs.filter(candidate => (
            candidate.dataset.disciplineMonth === month
            && !candidate.closest('[data-score-row]').classList.contains('pagination-filter-hidden')
            && !candidate.closest('[data-score-row]').classList.contains('pagination-page-hidden')
        ));
    };

    socket.on('discipline_score_updated_scoped', update => {
        if (String(update.yearId) !== page.dataset.yearId) return;
        inputs.forEach(input => {
            const row = input.closest('[data-score-row]');
            if (row?.dataset.classId !== String(update.classId)
                || row.dataset.studentId !== String(update.studentId)
                || input.dataset.disciplineMonth !== String(update.month)
                || lockManager.isLocallyLocked(input)) return;
            input.value = update.newScore ?? '';
            input.dataset.lastSaved = input.value;
            delete input.dataset.saveError;
            input.removeAttribute('aria-invalid');
        });
        refreshAverages();
        applyFilters();
    });
    socket.on('score_import_completed_scoped', () => window.location.reload());

    const updateSearchClearButton = () => {
        clearSearchButton.hidden = !search.value;
    };
    const applyFilters = () => {
        const keyword = normalize(search.value);
        const classId = classFilter.value;
        let visibleCount = 0;
        rows.forEach(row => {
            const matchesSearch = !keyword || normalize(row.dataset.search).includes(keyword);
            const matchesClass = classId === 'all' || row.dataset.classId === classId;
            const hidden = !(matchesSearch && matchesClass);
            row.classList.toggle('pagination-filter-hidden', hidden);
            if (!hidden) visibleCount += 1;
        });
        empty.hidden = visibleCount > 0;
        document.dispatchEvent(new Event('pagination:refresh'));
    };

    const persistScore = input => {
        const row = input.closest('[data-score-row]');
        const studentId = row?.dataset.studentId;
        const rawScore = input.value.trim();
        if (!row || !studentId) return Promise.resolve(false);

        const score = rawScore === '' ? null : Number(rawScore);
        if (input.validity.badInput || (score !== null
            && (!Number.isFinite(score) || score < 0 || score > 10))) {
            input.setAttribute('aria-invalid', 'true');
            input.dataset.saveError = 'Điểm phải từ 0 đến 10.';
            setStatus('Điểm phải từ 0 đến 10.', 'error');
            return Promise.resolve(false);
        }
        input.removeAttribute('aria-invalid');
        if (input.dataset.lastSaved === rawScore) return Promise.resolve(true);

        const previousSave = pendingSaves.get(input) || Promise.resolve();
        let currentSave;
        currentSave = previousSave.catch(() => {}).then(async () => {
            if (input.dataset.lastSaved === rawScore) return true;

            setStatus('Đang lưu...', 'saving');
            const body = new URLSearchParams({
                id_lop: row.dataset.classId,
                id_tn: studentId,
                thang: input.dataset.disciplineMonth,
                diem: rawScore
            });
            const response = await fetch(page.dataset.saveUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || 'Không thể lưu điểm kỷ luật.');
            }
            input.dataset.lastSaved = rawScore;
            return true;
        }).catch(error => {
            input.dataset.saveError = error.message || 'Không thể lưu điểm kỷ luật.';
            setStatus(input.dataset.saveError, 'error');
            return false;
        }).finally(() => {
            if (pendingSaves.get(input) === currentSave) pendingSaves.delete(input);
            if (!pendingSaves.size && !inputs.some(candidate => (
                candidate.dataset.saveError || candidate.getAttribute('aria-invalid')
            ))) {
                setStatus('Đã lưu', 'saved');
            }
        });
        pendingSaves.set(input, currentSave);
        return currentSave;
    };

    const scheduleSave = input => {
        const previousTimer = saveTimers.get(input);
        if (previousTimer) clearTimeout(previousTimer);
        saveTimers.set(input, window.setTimeout(() => {
            saveTimers.delete(input);
            formatScore(input);
            refreshAverages();
            persistScore(input);
        }, 400));
    };

    const queuePendingScores = () => {
        let scoresChanged = false;
        inputs.forEach(input => {
            const timer = saveTimers.get(input);
            if (!timer && !pendingSaves.has(input)) return;
            if (timer) {
                clearTimeout(timer);
                saveTimers.delete(input);
            }
            formatScore(input);
            scoresChanged = true;
            persistScore(input);
        });
        if (scoresChanged) refreshAverages();
    };

    const flushAndWaitForSaves = async () => {
        queuePendingScores();
        while (pendingSaves.size || saveTimers.size) {
            queuePendingScores();
            const results = await Promise.all([...pendingSaves.values()]);
            if (results.some(saved => !saved)) {
                throw new Error('Không thể tiếp tục vì có điểm chưa lưu được.');
            }
        }
        if (inputs.some(input => input.getAttribute('aria-invalid') || input.dataset.saveError)) {
            throw new Error('Hãy sửa các ô điểm chưa hợp lệ trước khi tiếp tục.');
        }
    };

    inputs.forEach(input => {
        input.addEventListener('focus', () => input.select());
        input.addEventListener('focus', async () => {
            const acquired = await lockManager.acquire(input);
            if (!acquired && document.activeElement === input) input.blur();
        });
        input.addEventListener('input', () => {
            delete input.dataset.saveError;
            input.removeAttribute('aria-invalid');
            refreshAverages();
            scheduleSave(input);
        });
        input.addEventListener('change', () => {
            const timer = saveTimers.get(input);
            if (timer) clearTimeout(timer);
            saveTimers.delete(input);
            persistScore(input);
        });
        input.addEventListener('blur', () => {
            const timer = saveTimers.get(input);
            if (timer) clearTimeout(timer);
            saveTimers.delete(input);
            formatScore(input);
            refreshAverages();
            persistScore(input).finally(() => lockManager.release(input));
        });
        input.addEventListener('keydown', event => {
            if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
            event.preventDefault();
            formatScore(input);
            refreshAverages();
            const columnInputs = visibleInputsInColumn(input);
            const nextInput = columnInputs[
                columnInputs.indexOf(input) + (event.key === 'ArrowUp' ? -1 : 1)
            ];
            persistScore(input);
            nextInput?.focus();
        });
    });

    search.addEventListener('input', () => {
        updateSearchClearButton();
        applyFilters();
    });
    clearSearchButton.addEventListener('click', () => {
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        search.focus();
    });
    classFilter.addEventListener('change', applyFilters);
    updateSearchClearButton();

    exportButton.addEventListener('click', async () => {
        exportButton.disabled = true;
        try {
            await flushAndWaitForSaves();
            const matchingRows = rows.filter(row => !row.classList.contains('pagination-filter-hidden'));
            const response = await fetch(page.dataset.exportUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    rows: matchingRows.map(row => [row.dataset.studentId, row.dataset.classId])
                })
            });
            if (!response.ok) {
                let message = 'Không thể xuất file Excel.';
                if (response.headers.get('content-type')?.includes('application/json')) {
                    const result = await response.json();
                    message = result.error || message;
                }
                throw new Error(message);
            }

            const workbook = await response.blob();
            if (!workbook.size) throw new Error('File Excel được xuất không có dữ liệu.');
            const url = URL.createObjectURL(workbook);
            const link = document.createElement('a');
            const fileName = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1];
            link.href = url;
            link.download = fileName || 'diem-ky-luat.xlsx';
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            setStatus(error.message || 'Không thể xuất file Excel.', 'error');
        } finally {
            exportButton.disabled = false;
        }
    });

    refreshAverages();
    applyFilters();
})();
