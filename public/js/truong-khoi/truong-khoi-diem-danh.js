(() => {
    const page = document.querySelector('.tk-class-page[data-export-url]');
    const search = document.getElementById('attendance-search');
    const clearSearchButton = document.getElementById('attendance-search-clear');
    const classFilter = document.getElementById('attendance-class-filter');
    const exportButton = document.getElementById('attendance-export');
    const saveStatus = document.getElementById('attendance-save-status');
    const saveStatusText = document.getElementById('attendance-save-status-text');
    const empty = document.getElementById('attendance-no-results');
    const dateRangeForm = document.getElementById('attendance-date-range');
    const dateRangeStart = document.getElementById('attendance-range-from');
    const dateRangeEnd = document.getElementById('attendance-range-to');
    const rows = [...document.querySelectorAll('[data-attendance-row]')];
    const inputs = [...document.querySelectorAll('.attendance-code-input')];
    const tableScroll = document.querySelector('.score-table-scroll');
    if (!page || !search || !clearSearchButton || !classFilter || !exportButton || !rows.length || !tableScroll) return;

    dateRangeForm.addEventListener('submit', event => {
        const startDate = Date.parse(`${dateRangeStart.value}T00:00:00.000Z`);
        const endDate = Date.parse(`${dateRangeEnd.value}T00:00:00.000Z`);
        const rangeLength = (endDate - startDate) / 86400000 + 1;
        if (!Number.isInteger(rangeLength) || rangeLength < 1 || rangeLength > 31) {
            event.preventDefault();
            dateRangeEnd.setCustomValidity('Khoảng ngày lọc tối đa 31 ngày.');
            dateRangeEnd.reportValidity();
            return;
        }
        dateRangeEnd.setCustomValidity('');
    });
    [dateRangeStart, dateRangeEnd].forEach(input =>
        input.addEventListener('input', () => dateRangeEnd.setCustomValidity(''))
    );

    const statusCodeByLabel = new Map([
        ['Có mặt', '-'],
        ['Đi sớm', 'S'],
        ['Đi trễ', 'T'],
        ['Vắng phép', 'P'],
        ['Vắng có phép', 'P'],
        ['Vắng không phép', 'V']
    ]);
    const allowedCodes = new Set(['-', 'S', 'T', 'P', 'V']);
    const pendingSaves = new Map();
    const saveTimers = new Map();
    const setStatus = (message, state) => {
        saveStatusText.textContent = message;
        saveStatus.dataset.state = state;
    };
    const codeForStatus = status => {
        const value = String(status || '').trim();
        const code = value.toUpperCase();
        if (allowedCodes.has(code)) return code;
        return statusCodeByLabel.get(value) || '';
    };
    const updateInputStyle = input => {
        ['is-present', 'is-early', 'is-late', 'is-excused', 'is-absent', 'is-empty']
            .forEach(className => input.classList.remove(className));
        const styleByCode = {
            '-': 'is-present',
            S: 'is-early',
            T: 'is-late',
            P: 'is-excused',
            V: 'is-absent'
        };
        input.classList.add(styleByCode[input.value] || 'is-empty');
    };

    const normalize = value => String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('vi')
        .trim()
        .replace(/\s+/g, ' ');

    const updateStickyColumnShadow = () => {
        tableScroll.classList.toggle('has-horizontal-scroll', tableScroll.scrollLeft > 4);
    };
    tableScroll.addEventListener('scroll', updateStickyColumnShadow, { passive: true });
    updateStickyColumnShadow();

    const socket = io();
    let lockManager;
    const updateInputAvailability = () => {
        inputs.forEach(input => {
            input.disabled = !lockManager?.ready || lockManager.isRemoteLocked(input);
            input.readOnly = lockManager?.isPending(input) || false;
        });
    };
    lockManager = window.createAttendanceCellLockManager({
        socket,
        inputs,
        yearId: page.dataset.yearId,
        onStateChange: updateInputAvailability,
        onError: message => setStatus(message, 'error')
    });
    updateInputAvailability();

    socket.on('attendance_entry_updated', update => {
        if (String(update.yearId) !== page.dataset.yearId) return;
        const input = inputs.find(candidate =>
            candidate.dataset.classId === String(update.classId)
            && candidate.dataset.studentId === String(update.studentId)
            && candidate.dataset.attendanceDate === update.attendanceDate
            && candidate.dataset.sessionType === update.sessionType
        );
        if (!input || pendingSaves.has(input) || lockManager.isLocallyLocked(input)
            || document.activeElement === input) return;

        input.value = codeForStatus(update.status);
        input.dataset.lastSaved = input.value;
        delete input.dataset.saveError;
        input.removeAttribute('aria-invalid');
        updateInputStyle(input);
        if (!pendingSaves.size) setStatus('Đã đồng bộ', 'saved');
    });

    const persistInput = input => {
        const rawCode = input.value.trim().toUpperCase();
        input.value = rawCode;
        if (rawCode && !allowedCodes.has(rawCode)) {
            input.setAttribute('aria-invalid', 'true');
            input.dataset.saveError = 'Mã điểm danh phải là -, S, T, P hoặc V.';
            setStatus(input.dataset.saveError, 'error');
            return Promise.resolve(false);
        }
        input.removeAttribute('aria-invalid');

        const previousSave = pendingSaves.get(input) || Promise.resolve(true);
        let currentSave;
        currentSave = previousSave.catch(() => false).then(async () => {
            const statusCode = input.value.trim().toUpperCase();
            if (input.dataset.lastSaved === statusCode) {
                delete input.dataset.saveError;
                return true;
            }

            setStatus('Đang lưu...', 'saving');
            const body = new URLSearchParams({
                id_lop: input.dataset.classId,
                id_tn: input.dataset.studentId,
                ngay_diem_danh: input.dataset.attendanceDate,
                loai_buoi: input.dataset.sessionType,
                trang_thai: statusCode
            });
            const response = await fetch(page.dataset.saveUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.message || 'Không thể lưu điểm danh.');
            }

            input.dataset.lastSaved = result.statusCode ?? statusCode;
            if (input.value.trim().toUpperCase() === statusCode) {
                input.value = input.dataset.lastSaved;
                updateInputStyle(input);
            }
            delete input.dataset.saveError;
            return true;
        }).catch(error => {
            input.dataset.saveError = error.message || 'Không thể lưu điểm danh.';
            input.setAttribute('aria-invalid', 'true');
            setStatus(input.dataset.saveError, 'error');
            return false;
        }).finally(() => {
            if (pendingSaves.get(input) === currentSave) pendingSaves.delete(input);
            if (!pendingSaves.size && !saveTimers.size) {
                const failedInput = inputs.find(candidate => candidate.dataset.saveError);
                setStatus(failedInput?.dataset.saveError || 'Đã lưu', failedInput ? 'error' : 'saved');
            }
        });
        pendingSaves.set(input, currentSave);
        return currentSave;
    };

    const clearSaveTimer = input => {
        const timer = saveTimers.get(input);
        if (timer) window.clearTimeout(timer);
        saveTimers.delete(input);
    };
    const scheduleSave = input => {
        clearSaveTimer(input);
        saveTimers.set(input, window.setTimeout(() => {
            saveTimers.delete(input);
            persistInput(input);
        }, 350));
    };
    const visibleInputsInColumn = input => inputs.filter(candidate =>
        candidate.dataset.attendanceColumn === input.dataset.attendanceColumn
        && !candidate.closest('[data-attendance-row]').classList.contains('pagination-filter-hidden')
        && !candidate.closest('[data-attendance-row]').classList.contains('pagination-page-hidden')
    );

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
            input.value = input.value.toUpperCase();
            delete input.dataset.saveError;
            input.removeAttribute('aria-invalid');
            updateInputStyle(input);
            scheduleSave(input);
        });
        input.addEventListener('change', () => {
            clearSaveTimer(input);
            persistInput(input);
        });
        input.addEventListener('blur', () => {
            clearSaveTimer(input);
            const wasLocallyEditing = input.dataset.localEditing === 'true';
            delete input.dataset.localEditing;
            persistInput(input).finally(() => {
                if (wasLocallyEditing && document.activeElement !== input) {
                    lockManager.release(input);
                }
            });
        });
        input.addEventListener('keydown', event => {
            if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
            event.preventDefault();
            clearSaveTimer(input);
            persistInput(input);
            const columnInputs = visibleInputsInColumn(input);
            const direction = event.key === 'ArrowUp' ? -1 : 1;
            columnInputs[columnInputs.indexOf(input) + direction]?.focus();
        });
        updateInputStyle(input);
    });

    const flushPendingSaves = async () => {
        inputs.forEach(input => {
            clearSaveTimer(input);
            if (input.value.trim().toUpperCase() !== input.dataset.lastSaved) {
                persistInput(input);
            }
        });
        while (pendingSaves.size) {
            const results = await Promise.all([...pendingSaves.values()]);
            if (results.some(saved => !saved)) {
                throw new Error('Không thể xuất file vì có trạng thái điểm danh chưa lưu được.');
            }
        }
        if (inputs.some(input => input.dataset.saveError || input.getAttribute('aria-invalid'))) {
            throw new Error('Hãy sửa mã điểm danh chưa hợp lệ trước khi xuất file.');
        }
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
        if (empty) empty.hidden = visibleCount > 0;
        document.dispatchEvent(new Event('pagination:refresh'));
    };

    const selectRow = (row, focus = true) => {
        rows.forEach(candidate => {
            const selected = candidate === row;
            candidate.classList.toggle('is-selected', selected);
            candidate.setAttribute('aria-selected', String(selected));
        });
        if (focus) row.focus({ preventScroll: true });
    };

    rows.forEach(row => {
        row.addEventListener('click', event =>
            selectRow(row, !event.target.closest('.attendance-code-input'))
        );
        row.addEventListener('keydown', event => {
            if (event.target !== row) return;
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            selectRow(row);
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
    classFilter.addEventListener('change', applyFilters);

    exportButton.addEventListener('click', async () => {
        exportButton.disabled = true;
        saveStatus.dataset.state = 'saving';
        saveStatusText.textContent = 'Đang xuất...';
        try {
            await flushPendingSaves();
            const matchingRows = rows.filter(row =>
                !row.classList.contains('pagination-filter-hidden')
            );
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
            link.download = fileName || 'diem-danh-truong-khoi.xlsx';
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            saveStatus.dataset.state = 'saved';
            saveStatusText.textContent = 'Đã xuất file';
        } catch (error) {
            saveStatus.dataset.state = 'error';
            saveStatusText.textContent = error.message || 'Không thể xuất file.';
        } finally {
            exportButton.disabled = false;
        }
    });

    updateSearchClearButton();
    applyFilters();
})();
