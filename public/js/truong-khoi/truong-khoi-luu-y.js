(() => {
    const page = document.querySelector('.tk-class-page');
    const filterForm = document.getElementById('note-filter');
    const entryForm = document.getElementById('note-entry-form');
    const search = document.getElementById('note-search');
    const classFilter = document.getElementById('note-class-filter');
    const noResults = document.getElementById('note-no-results');
    if (!page || !filterForm || !entryForm || !search || !classFilter || !noResults) return;

    const rows = [...entryForm.querySelectorAll('[data-note-row]')];
    const inputs = [...entryForm.querySelectorAll('[data-note-input]')];
    const savedValues = new Map();
    const pendingSaves = new Map();
    const pendingValues = new Map();
    const saveTimers = new Map();
    const socket = io();

    inputs.forEach(input => {
        const studentId = input.dataset.studentId;
        if (!savedValues.has(studentId)) savedValues.set(studentId, input.value);
    });

    let lockManager;
    const updateInputAvailability = () => {
        inputs.forEach(input => {
            input.disabled = !lockManager?.ready || lockManager.isRemoteLocked(input);
            input.readOnly = lockManager?.isPending(input) || false;
        });
    };
    lockManager = window.createNoteCellLockManager({
        socket,
        inputs,
        yearId: page.dataset.yearId,
        onStateChange: updateInputAvailability,
        onError: message => window.showAppToast(message, 'error')
    });
    updateInputAvailability();

    const normalize = value => String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase('vi')
        .trim()
        .replace(/\s+/g, ' ');

    const resizeNote = input => {
        input.style.height = '30px';
        input.style.height = `${Math.max(input.scrollHeight, 30)}px`;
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
        noResults.hidden = visibleCount > 0;
        document.dispatchEvent(new Event('pagination:refresh'));
    };

    const syncResponsiveInputs = (input, studentId) => {
        inputs.filter(item => item !== input && item.dataset.studentId === studentId)
            .forEach(item => { item.value = input.value; });
    };

    socket.on('note_updated_scoped', update => {
        if (String(update.yearId) !== page.dataset.yearId
            || String(update.month) !== page.dataset.month) return;
        const studentId = String(update.studentId);
        const matchingInputs = inputs.filter(input => (
            input.dataset.studentId === studentId
            && input.dataset.classId === String(update.classId)
        ));
        if (!matchingInputs.length || matchingInputs.some(input => lockManager.isLocallyLocked(input))) return;
        const savedValue = savedValues.get(studentId) ?? '';
        if (matchingInputs.some(input => input.value !== savedValue)) return;
        const content = String(update.newContent ?? '');
        matchingInputs.forEach(input => {
            input.value = content;
            resizeNote(input);
        });
        savedValues.set(studentId, content);
    });

    const persistNote = input => {
        const studentId = input.dataset.studentId;
        const classId = input.dataset.classId;
        const content = input.value;
        if (!studentId || !classId || savedValues.get(studentId) === content) {
            return Promise.resolve();
        }
        if (pendingValues.get(studentId) === content) {
            return pendingSaves.get(studentId) || Promise.resolve();
        }

        const previousSave = pendingSaves.get(studentId) || Promise.resolve();
        let currentSave;
        currentSave = previousSave.catch(() => {}).then(async () => {
            const body = new URLSearchParams({
                nien_khoa: page.dataset.yearId,
                id_lop: classId,
                thang: page.dataset.month,
                id_tn: studentId,
                noi_dung: content
            });
            const response = await fetch(page.dataset.saveUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body
            });
            let result;
            try {
                result = await response.json();
            } catch {
                throw new Error('Máy chủ trả về phản hồi không hợp lệ.');
            }
            if (!response.ok || !result.success) {
                throw new Error(result.message || 'Không thể lưu lưu ý.');
            }
            savedValues.set(studentId, content);
        }).catch(error => {
            window.showAppToast(error.message || 'Lỗi lưu lưu ý.', 'error');
            throw error;
        }).finally(() => {
            if (pendingSaves.get(studentId) === currentSave) {
                pendingSaves.delete(studentId);
                pendingValues.delete(studentId);
            }
        });

        pendingValues.set(studentId, content);
        pendingSaves.set(studentId, currentSave);
        return currentSave;
    };

    const scheduleSave = input => {
        const studentId = input.dataset.studentId;
        syncResponsiveInputs(input, studentId);
        const previousTimer = saveTimers.get(studentId);
        if (previousTimer) clearTimeout(previousTimer);
        saveTimers.set(studentId, window.setTimeout(() => {
            saveTimers.delete(studentId);
            persistNote(input).catch(() => {});
        }, 500));
    };

    const flushAndWaitForSaves = async () => {
        for (const [studentId, timer] of saveTimers) {
            clearTimeout(timer);
            saveTimers.delete(studentId);
            const input = inputs.find(item => item.dataset.studentId === studentId);
            if (input) persistNote(input);
        }
        while (saveTimers.size || pendingSaves.size) {
            for (const [studentId, timer] of saveTimers) {
                clearTimeout(timer);
                saveTimers.delete(studentId);
                const input = inputs.find(item => item.dataset.studentId === studentId);
                if (input) persistNote(input);
            }
            await Promise.all([...pendingSaves.values()]);
        }
    };

    inputs.forEach(input => {
        resizeNote(input);
        input.addEventListener('input', () => scheduleSave(input));
        input.addEventListener('input', () => resizeNote(input));
        input.addEventListener('focus', async () => {
            const acquired = await lockManager.acquire(input);
            if (!acquired && document.activeElement === input) input.blur();
        });
        input.addEventListener('blur', () => {
            const studentId = input.dataset.studentId;
            const timer = saveTimers.get(studentId);
            if (timer) clearTimeout(timer);
            saveTimers.delete(studentId);
            persistNote(input)
                .catch(() => {})
                .finally(() => lockManager.release(input))
                .catch(() => {});
        });
    });

    search.addEventListener('input', applyFilters);
    classFilter.addEventListener('change', applyFilters);
    filterForm.querySelector('#note-month')
        .addEventListener('change', () => filterForm.requestSubmit());
    filterForm.addEventListener('submit', event => {
        event.preventDefault();
        flushAndWaitForSaves()
            .then(() => HTMLFormElement.prototype.submit.call(filterForm))
            .catch(error => {
                window.showAppToast(
                    error.message || 'Không thể lưu trước khi chuyển tháng.',
                    'error'
                );
            });
    });

    applyFilters();
})();
