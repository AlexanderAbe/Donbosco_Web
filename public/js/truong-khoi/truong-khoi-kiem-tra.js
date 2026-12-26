(() => {
    const page = document.querySelector('.tk-class-page');
    const search = document.getElementById('score-search');
    const clearSearchButton = document.getElementById('score-search-clear');
    const classFilter = document.getElementById('class-filter');
    const examDateGradeFilter = document.getElementById('exam-date-grade-filter');
    const saveStatus = document.getElementById('score-save-status');
    const saveStatusText = document.getElementById('score-save-status-text');
    const exportButton = document.getElementById('score-export');
    const examDateInputs = [...document.querySelectorAll('[data-exam-date-input]')];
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
            input.disabled = !input.dataset.examDate
                || input.dataset.dateSaving === 'true'
                || !lockManager?.ready
                || lockManager.isRemoteLocked(input);
            input.readOnly = lockManager?.isPending(input) || false;
        });
    };
    lockManager = window.createExamCellLockManager({
        socket,
        inputs,
        onStateChange: updateInputAvailability,
        onError: message => setStatus(message, 'error')
    });
    updateInputAvailability();
    const formatDate = value => {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
        return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
    };
    const parseDate = value => {
        if (value === '') return '';
        const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
        if (!match) return null;
        const [, day, month, year] = match;
        const parsed = new Date(Number(year), Number(month) - 1, Number(day));
        if (parsed.getFullYear() !== Number(year)
            || parsed.getMonth() !== Number(month) - 1
            || parsed.getDate() !== Number(day)) return null;
        return `${year}-${month}-${day}`;
    };
    const formatExamDateInput = dateInput => {
        const value = dateInput.value;
        const cursor = dateInput.selectionStart ?? value.length;
        const digitsBeforeCursor = value.slice(0, cursor).replace(/\D/g, '').length;
        const digits = value.replace(/\D/g, '').slice(0, 8);
        let formatted = digits.slice(0, 2);
        if (digits.length >= 2) formatted += '/';
        if (digits.length > 2) formatted += digits.slice(2, 4);
        if (digits.length >= 4) formatted += '/';
        if (digits.length > 4) formatted += digits.slice(4);
        const separatorCount = Number(digitsBeforeCursor >= 2) + Number(digitsBeforeCursor >= 4);
        dateInput.value = formatted;
        const nextCursor = Math.min(digitsBeforeCursor + separatorCount, formatted.length);
        dateInput.setSelectionRange(nextCursor, nextCursor);
    };
    const getSelectedGradeId = () => (
        examDateGradeFilter?.value || page.dataset.singleGradeId
    ) || '';
    const getExamDates = (examNumber, gradeId = '') => [...new Set(rows
        .filter(row => !gradeId || row.dataset.gradeId === gradeId)
        .map(row => row.querySelector(`[data-exam-number="${examNumber}"]`)?.dataset.examDate)
        .filter(Boolean))];
    const updateExamDateInputs = () => {
        const gradeId = getSelectedGradeId();
        examDateInputs.forEach(dateInput => {
            const dates = getExamDates(dateInput.dataset.examDateInput, gradeId);
            const displayDates = gradeId ? dates : getExamDates(dateInput.dataset.examDateInput);
            const date = dates.length === 1 ? formatDate(dates[0]) : '';
            dateInput.dataset.gradeId = gradeId;
            dateInput.disabled = !gradeId || dateInput.dataset.saving === 'true';
            dateInput.placeholder = 'dd/mm/yyyy';
            dateInput.title = 'Ngày kiểm tra chung cho các lớp trong khối; nhập dd/mm/yyyy';
            const display = document.querySelector(`[data-column-date="${dateInput.dataset.examDateInput}"]`);
            display.replaceChildren();
            display.hidden = displayDates.length <= 1;
            if (displayDates.length > 1) {
                displayDates.forEach((displayDate, index) => {
                    if (index) display.appendChild(document.createElement('br'));
                    display.append(document.createTextNode(formatDate(displayDate)));
                });
            }
            if (document.activeElement !== dateInput && dateInput.dataset.saving !== 'true') {
                dateInput.value = date;
                dateInput.dataset.lastSaved = date;
            }
        });
    };
    const saveExamDate = async dateInput => {
        const rawDate = dateInput.value.trim();
        if (rawDate === dateInput.dataset.lastSaved) return;
        const gradeId = dateInput.dataset.gradeId;
        const examNumber = dateInput.dataset.examDateInput;
        const isoDate = parseDate(rawDate);
        if (!gradeId) {
            setStatus('Chọn khối trước khi nhập ngày kiểm tra.', 'error');
            return;
        }
        if (isoDate === null) {
            setStatus('Ngày kiểm tra phải đúng định dạng dd/mm/yyyy.', 'error');
            return;
        }

        const affectedInputs = inputs.filter(input => (
            input.closest('[data-score-row]').dataset.gradeId === gradeId
            && input.dataset.examNumber === examNumber
        ));
        dateInput.dataset.saving = 'true';
        affectedInputs.forEach(input => { input.dataset.dateSaving = 'true'; });
        updateExamDateInputs();
        updateInputAvailability();
        setStatus('Đang lưu ngày kiểm tra...', 'saving');
        try {
            const response = await fetch(page.dataset.dateUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    id_khoi: gradeId,
                    bai_kiem_tra: examNumber,
                    ngay_kiem_tra: rawDate
                })
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || 'Không thể lưu ngày kiểm tra.');
            }
            affectedInputs.forEach(input => {
                input.dataset.examDate = result.date || '';
            });
            dateInput.value = formatDate(result.date);
            dateInput.dataset.lastSaved = dateInput.value;
            setStatus('Đã lưu ngày kiểm tra', 'saved');
        } catch (error) {
            setStatus(error.message || 'Không thể lưu ngày kiểm tra.', 'error');
        } finally {
            delete dateInput.dataset.saving;
            affectedInputs.forEach(input => { delete input.dataset.dateSaving; });
            updateExamDateInputs();
            updateInputAvailability();
        }
    };
    examDateInputs.forEach(dateInput => {
        dateInput.addEventListener('focus', () => dateInput.select());
        dateInput.addEventListener('blur', () => { saveExamDate(dateInput); });
        dateInput.addEventListener('input', () => formatExamDateInput(dateInput));
        dateInput.addEventListener('keydown', event => {
            if (event.key === 'Backspace' && dateInput.selectionStart === dateInput.selectionEnd
                && dateInput.selectionStart > 0
                && dateInput.value[dateInput.selectionStart - 1] === '/') {
                dateInput.setSelectionRange(dateInput.selectionStart - 1, dateInput.selectionStart - 1);
            } else if (event.key === 'Delete' && dateInput.selectionStart === dateInput.selectionEnd
                && dateInput.value[dateInput.selectionStart] === '/') {
                dateInput.setSelectionRange(dateInput.selectionStart + 1, dateInput.selectionStart + 1);
            }
            if (event.key !== 'Enter') return;
            event.preventDefault();
            dateInput.blur();
        });
    });
    updateExamDateInputs();
    const refreshVisibleScoreData = () => {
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
        updateExamDateInputs();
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
    socket.on('exam_date_updated', update => {
        const date = update.date || '';
        inputs.forEach(input => {
            if (input.dataset.lockYearId !== String(page.dataset.yearId)
                || input.dataset.examNumber !== String(update.examNumber)
                || input.closest('[data-score-row]').dataset.gradeId !== String(update.gradeId)) return;
            input.dataset.examDate = date;
            delete input.dataset.dateSaving;
        });
        updateExamDateInputs();
        updateInputAvailability();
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
    examDateGradeFilter?.addEventListener('change', updateExamDateInputs);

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
