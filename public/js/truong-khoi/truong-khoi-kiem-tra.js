(() => {
    const page = document.querySelector('.tk-class-page');
    const search = document.getElementById('score-search');
    const clearSearchButton = document.getElementById('score-search-clear');
    const classFilter = document.getElementById('class-filter');
    const saveStatus = document.getElementById('score-save-status');
    const saveStatusText = document.getElementById('score-save-status-text');
    const exportButton = document.getElementById('score-export');
    const rows = [...document.querySelectorAll('[data-score-row]')];
    const inputs = [...document.querySelectorAll('.score-input')];
    const empty = document.getElementById('score-no-results');
    const scoreTableScroll = document.querySelector('.score-table-scroll');
    if (!page || !rows.length || !scoreTableScroll) return;

    const updateStickyColumnShadow = () => {
        scoreTableScroll.classList.toggle('has-horizontal-scroll', scoreTableScroll.scrollLeft > 4);
    };
    scoreTableScroll.addEventListener('scroll', updateStickyColumnShadow, { passive: true });
    updateStickyColumnShadow();

    const normalize = value => String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('vi')
        .trim()
        .replace(/\s+/g, ' ');
    const pendingSaves = new Map();
    const setStatus = (message, state) => {
        saveStatusText.textContent = message;
        saveStatus.dataset.state = state;
    };

    const socket = io();
    let lockManager;
    const updateInputAvailability = () => {
        inputs.forEach(input => {
            input.disabled = !lockManager?.ready || lockManager.isRemoteLocked(input);
            input.readOnly = lockManager?.isPending(input) || false;
        });
    };
    lockManager = window.createExamCellLockManager({
        socket,
        inputs,
        onStateChange: updateInputAvailability,
        onError: message => setStatus(message, 'error')
    });
    const refreshVisibleScoreData = () => {
        const filteredRows = rows.filter(row => !row.classList.contains('pagination-filter-hidden'));
        document.querySelectorAll('[data-column-date]').forEach(cell => {
            const examNumber = cell.dataset.columnDate;
            const dates = [...new Set(filteredRows
                .map(row => row.querySelector(`[data-exam-number="${examNumber}"]`)?.dataset.examDate)
                .filter(Boolean))];
            cell.replaceChildren();
            if (!dates.length) {
                cell.textContent = '-';
            } else {
                dates.forEach((date, index) => {
                    if (index > 0) cell.appendChild(document.createElement('br'));
                    cell.append(document.createTextNode(date));
                });
            }

        });

        rows.forEach(row => {
            const rowInputs = [...row.querySelectorAll('.score-input')];
            const enteredScores = rowInputs
                .map(input => input.value.trim())
                .filter(value => value !== '')
                .map(Number)
                .filter(score => Number.isFinite(score) && score >= 0 && score <= 10);
            const averageCell = row.querySelector('[data-score-average]');
            const averageScore = enteredScores.length
                ? enteredScores.reduce((total, score) => total + score, 0) / enteredScores.length
                : null;
            averageCell.textContent = averageScore === null ? '—' : averageScore.toFixed(2);
            averageCell.classList.toggle('is-low', averageScore !== null && Number(averageScore.toFixed(2)) < 5);
            averageCell.classList.toggle('is-empty', averageScore === null);

            rowInputs.forEach(input => {
                input.classList.toggle('is-low', input.value !== '' && Number(input.value) < 5);
            });
        });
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
        refreshVisibleScoreData();
        document.dispatchEvent(new Event('pagination:refresh'));
    };

    socket.on('exam_score_updated', update => {
        inputs.forEach(input => {
            const context = input.dataset;
            if (context.lockYearId !== String(update.yearId)
                || context.lockClassId !== String(update.classId)
                || context.lockExamNumber !== String(update.examNumber)
                || context.lockStudentId !== String(update.studentId)
                || lockManager.isLocallyLocked(input)) return;
            input.value = update.score ?? '';
            input.dataset.lastSaved = update.score ?? '';
        });
        refreshVisibleScoreData();
        applyFilters();
    });

    const saveCell = input => {
        const row = input.closest('[data-score-row]');
        const rawScore = input.value.trim();
        if (input.validity.badInput || (rawScore !== ''
            && (!Number.isFinite(Number(rawScore)) || Number(rawScore) < 0 || Number(rawScore) > 10))) {
            setStatus('Điểm phải từ 0.00 đến 10.00', 'error');
            input.setAttribute('aria-invalid', 'true');
            return Promise.resolve(false);
        }
        input.removeAttribute('aria-invalid');
        const previous = pendingSaves.get(input) || Promise.resolve();
        const save = previous.catch(() => {}).then(async () => {
            if (input.dataset.lastSaved === rawScore) return true;
            setStatus('Đang lưu...', 'saving');
            const body = new URLSearchParams({
                id_lop: row.dataset.classId,
                id_tn: row.dataset.studentId,
                bai_kiem_tra: input.dataset.examNumber,
                diem_so: rawScore
            });
            const response = await fetch(page.dataset.saveUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || 'Không thể lưu điểm.');
            }
            input.dataset.lastSaved = rawScore;
            delete input.dataset.saveError;
            return true;
        }).catch(error => {
            input.dataset.saveError = error.message || 'Lỗi lưu điểm.';
            setStatus(error.message || 'Lỗi lưu điểm.', 'error');
            return false;
        }).finally(() => {
            if (pendingSaves.get(input) === save) pendingSaves.delete(input);
            if (pendingSaves.size === 0) {
                const failedInput = inputs.find(candidate => candidate.dataset.saveError || candidate.getAttribute('aria-invalid'));
                setStatus(
                    failedInput?.dataset.saveError || (failedInput ? 'Kiểm tra lại điểm nhập.' : 'Đã lưu'),
                    failedInput ? 'error' : 'saved'
                );
            }
        });
        pendingSaves.set(input, save);
        return save;
    };

    const visibleInputsInColumn = input => {
        const examNumber = input.dataset.examNumber;
        return inputs.filter(candidate => (
            candidate.dataset.examNumber === examNumber
            && !candidate.closest('[data-score-row]').classList.contains('pagination-filter-hidden')
            && !candidate.closest('[data-score-row]').classList.contains('pagination-page-hidden')
        ));
    };

    inputs.forEach(input => {
        input.addEventListener('focus', () => input.select());
        input.addEventListener('focus', async () => {
            const acquired = await lockManager.acquire(input);
            if (acquired && document.activeElement === input) {
                input.dataset.localEditing = 'true';
            } else if (acquired) {
                lockManager.release(input);
            } else if (document.activeElement === input) {
                input.blur();
            }
        });
        input.addEventListener('input', () => {
            refreshVisibleScoreData();
            applyFilters();
        });
        input.addEventListener('blur', () => {
            if (input.dataset.localEditing !== 'true') {
                lockManager.release(input);
                return;
            }
            delete input.dataset.localEditing;
            saveCell(input).finally(() => {
                if (document.activeElement !== input) lockManager.release(input);
            });
        });
        input.addEventListener('keydown', event => {
            if (event.key !== 'Enter' && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            const columnInputs = visibleInputsInColumn(input);
            const currentIndex = columnInputs.indexOf(input);
            const direction = event.key === 'ArrowUp' ? -1 : 1;
            const nextInput = columnInputs[currentIndex + direction];
            saveCell(input);
            nextInput?.focus();
        });
    });

    const updateSearchClearButton = () => {
        clearSearchButton.hidden = !search.value;
    };
    search.addEventListener('input', () => {
        updateSearchClearButton();
        applyFilters();
    });
    clearSearchButton.addEventListener('click', () => {
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        search.focus();
    });
    updateSearchClearButton();
    classFilter.addEventListener('change', applyFilters);
    lowScoreFilter.addEventListener('change', applyFilters);

    exportButton.addEventListener('click', async () => {
        exportButton.disabled = true;
        try {
            if (inputs.some(input => input.dataset.saveError || input.getAttribute('aria-invalid'))) {
                throw new Error('Hãy sửa các ô điểm chưa hợp lệ trước khi xuất Excel.');
            }
            while (pendingSaves.size) {
                const results = await Promise.all([...pendingSaves.values()]);
                if (results.some(saved => !saved)) {
                    throw new Error('Không thể xuất Excel vì có điểm chưa lưu được.');
                }
            }

            const matchingRows = rows.filter(row => !row.classList.contains('pagination-filter-hidden'));
            const response = await fetch(page.dataset.exportUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    rows: matchingRows.map(row => [row.dataset.studentId, row.dataset.classId])
                })
            });
            if (!response.ok) {
                const result = await response.json();
                throw new Error(result.error || 'Không thể xuất file Excel.');
            }

            const workbook = await response.blob();
            const url = URL.createObjectURL(workbook);
            const link = document.createElement('a');
            const fileName = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1];
            link.href = url;
            link.download = fileName || 'diem-kiem-tra.xlsx';
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            setStatus(error.message || 'Không thể xuất file Excel.', 'error');
        } finally {
            exportButton.disabled = false;
        }
    });

    refreshVisibleScoreData();
    applyFilters();
})();
