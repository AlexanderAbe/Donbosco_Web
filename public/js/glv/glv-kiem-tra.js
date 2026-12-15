(() => {
    const scoreForm = document.getElementById('score-form');
    const saveStatus = document.getElementById('score-save-status');
    const saveStatusText = document.getElementById('score-save-status-text');
    const collapsedStatus = document.getElementById('exam-collapsed-status');

    if (scoreForm && saveStatus && saveStatusText) {
        const dateInput = document.getElementById('test-date');
        const hiddenDateInput = scoreForm.querySelector('[name="ngay_kiem_tra"]');
        const scoreLayouts = [...scoreForm.querySelectorAll('[data-score-layout]')];
        const desktopLayout = window.matchMedia('(min-width: 768px)');
        let lockManager;
        const updateScoreLayout = () => {
            scoreLayouts.forEach(layout => {
                const activeLayout = layout.dataset.scoreLayout === (desktopLayout.matches ? 'desktop' : 'mobile');
                layout.querySelectorAll('input').forEach(input => {
                    const isScoreInput = input.classList.contains('score-input');
                    input.disabled = !activeLayout || (isScoreInput
                        && (!lockManager?.ready || lockManager.isRemoteLocked(input)));
                    if (isScoreInput) input.readOnly = lockManager?.isPending(input) || false;
                });
            });
        };
        updateScoreLayout();
        desktopLayout.addEventListener('change', updateScoreLayout);
        dateInput?.addEventListener('change', () => {
            hiddenDateInput.value = dateInput.value;
            updateScoreLayout();
        });

        const pendingSaves = new Map();
        const saveTimers = new Map();
        const scoresWaitingForDate = new Set();
        const studentRows = [...scoreForm.querySelectorAll('[data-student-id][data-saved]')];
        const totalStudents = new Set(studentRows.map(row => row.dataset.studentId)).size;
        const savedStudents = new Set(studentRows
            .filter(row => row.dataset.saved === 'true')
            .map(row => row.dataset.studentId));
        const classId = scoreForm.dataset.classId;
        const yearId = scoreForm.dataset.yearId;
        const examNumber = scoreForm.dataset.examNumber;
        const socket = io();

        socket.on('exam_date_updated', ({ date }) => {
            const normalizedDate = date || '';
            if (dateInput) dateInput.value = normalizedDate;
            if (hiddenDateInput) hiddenDateInput.value = normalizedDate;
            const mobileDateInput = document.getElementById('test-date-mobile');
            if (mobileDateInput) mobileDateInput.value = normalizedDate;
            updateScoreLayout();
        });

        const updateStudentSaved = (studentId, saved) => {
            scoreForm.querySelectorAll('[data-student-id]').forEach(row => {
                if (row.dataset.studentId === studentId) row.dataset.saved = String(saved);
            });
            if (saved) savedStudents.add(studentId);
            else savedStudents.delete(studentId);
        };

        const setStatus = (text, saved) => {
            const isFullySaved = saved && savedStudents.size === totalStudents;
            saveStatus.classList.toggle('is-saved', isFullySaved);
            saveStatus.classList.toggle('is-unsaved', !isFullySaved);
            saveStatus.classList.remove(
                'bg-emerald-50', 'text-emerald-700', 'border-emerald-200',
                'bg-amber-50', 'text-amber-700', 'border-amber-200'
            );
            saveStatus.classList.add(
                ...(isFullySaved
                    ? ['bg-emerald-50', 'text-emerald-700', 'border-emerald-200']
                    : ['bg-amber-50', 'text-amber-700', 'border-amber-200'])
            );
            saveStatus.querySelector('i').className = `fa-solid ${isFullySaved ? 'fa-circle-check' : 'fa-clock'}`;
            saveStatusText.textContent = `${text} · Đã lưu ${savedStudents.size}/${totalStudents}`;
            collapsedStatus.classList.toggle('border-emerald-200', isFullySaved);
            collapsedStatus.classList.toggle('bg-emerald-50', isFullySaved);
            collapsedStatus.classList.toggle('text-emerald-700', isFullySaved);
            collapsedStatus.classList.toggle('border-amber-200', !isFullySaved);
            collapsedStatus.classList.toggle('bg-amber-50', !isFullySaved);
            collapsedStatus.classList.toggle('text-amber-700', !isFullySaved);
            collapsedStatus.textContent = `${savedStudents.size}/${totalStudents}`;
            collapsedStatus.setAttribute('aria-label', `Đã lưu ${savedStudents.size} trên ${totalStudents}`);
        };

        const scoreInputs = [...scoreForm.querySelectorAll('.score-input')];
        lockManager = window.createExamCellLockManager({
            socket,
            inputs: scoreInputs,
            rooms: [{ yearId, classId, examNumber }],
            onStateChange: updateScoreLayout,
            onError: message => setStatus(message, false)
        });

        socket.on('exam_score_updated', ({ studentId, score, saved }) => {
            const normalizedStudentId = String(studentId);
            const rows = scoreForm.querySelectorAll(`[data-student-id="${normalizedStudentId}"]`);
            if (!rows.length) return;

            updateStudentSaved(normalizedStudentId, saved);
            if (!pendingSaves.has(normalizedStudentId)
                && ![...saveTimers.keys()].some(input => input.closest('[data-student-id]')?.dataset.studentId === normalizedStudentId)) {
                rows.forEach(row => {
                    const input = row.querySelector('.score-input');
                    if (input && document.activeElement !== input) input.value = score ?? '';
                });
            }
            setStatus('Đã đồng bộ', true);
        });
        socket.on('score_import_completed', () => window.location.reload());

        const persistScore = input => {
            const row = input.closest('[data-student-id]');
            const studentId = row?.dataset.studentId;
            const rawScore = input.value.trim();
            if (!studentId) return Promise.resolve();

            const score = Number(rawScore);
            if (!Number.isFinite(score) || score < 0 || score > 10) {
                setStatus('Điểm phải từ 0 đến 10', false);
                return Promise.reject(new Error('Điểm phải nằm trong khoảng từ 0 đến 10.'));
            }

            const previousSave = pendingSaves.get(studentId) || Promise.resolve();
            setStatus('Đang lưu...', false);
            let currentSave;
            currentSave = previousSave.catch(() => {}).then(async () => {
                const body = new URLSearchParams({
                    nien_khoa: scoreForm.dataset.yearId,
                    id_lop: scoreForm.dataset.classId,
                    bai_kiem_tra: scoreForm.dataset.examNumber,
                    id_tn: studentId,
                    diem_so: rawScore,
                    ngay_kiem_tra: scoreForm.querySelector('[name="ngay_kiem_tra"]').value
                });
                const response = await fetch(scoreForm.dataset.saveUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body
                });
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || 'Không thể lưu điểm kiểm tra.');
                }
                updateStudentSaved(studentId, rawScore !== '');
            }).then(() => {
                if (pendingSaves.get(studentId) === currentSave) setStatus('Đã lưu', true);
            }).catch(error => {
                if (pendingSaves.get(studentId) === currentSave) {
                    setStatus(error.message || 'Lỗi lưu điểm kiểm tra', false);
                }
                throw error;
            }).finally(() => {
                if (pendingSaves.get(studentId) === currentSave) pendingSaves.delete(studentId);
            });
            pendingSaves.set(studentId, currentSave);
            return currentSave;
        };

        scoreInputs.forEach(input => {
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
            const scheduleSave = () => {
                if (!hiddenDateInput?.value) {
                    scoresWaitingForDate.add(input);
                    setStatus('Chọn ngày kiểm tra để lưu điểm', false);
                    return;
                }
                scoresWaitingForDate.delete(input);
                const previousTimer = saveTimers.get(input);
                if (previousTimer) clearTimeout(previousTimer);
                saveTimers.set(input, setTimeout(() => {
                    saveTimers.delete(input);
                    persistScore(input).catch(() => {});
                }, 400));
            };
            input.addEventListener('input', scheduleSave);
            input.addEventListener('change', () => {
                const timer = saveTimers.get(input);
                if (timer) clearTimeout(timer);
                saveTimers.delete(input);
                persistScore(input).catch(() => {});
            });
            input.addEventListener('blur', () => {
                const wasEditing = input.dataset.localEditing === 'true';
                delete input.dataset.localEditing;
                if (!wasEditing) {
                    lockManager.release(input);
                    return;
                }
                const timer = saveTimers.get(input);
                if (timer) {
                    clearTimeout(timer);
                    saveTimers.delete(input);
                    persistScore(input).catch(() => {}).finally(() => {
                        if (document.activeElement !== input) lockManager.release(input);
                    });
                    return;
                }
                if (scoresWaitingForDate.has(input)) return;
                const studentId = input.closest('[data-student-id]')?.dataset.studentId;
                Promise.resolve(pendingSaves.get(studentId))
                    .catch(() => {})
                    .finally(() => {
                        if (document.activeElement !== input) lockManager.release(input);
                    });
            });
        });

        const flushAndWaitForSaves = async () => {
            for (const [input, timer] of saveTimers) {
                clearTimeout(timer);
                saveTimers.delete(input);
                persistScore(input).catch(() => {});
            }
            while (saveTimers.size || pendingSaves.size) {
                for (const [input, timer] of saveTimers) {
                    clearTimeout(timer);
                    saveTimers.delete(input);
                    persistScore(input).catch(() => {});
                }
                await Promise.all([...pendingSaves.values()]);
            }
        };

        document.addEventListener('exam-date-save', async event => {
            const { date, exam } = event.detail || {};
            const selectedExam = Number(exam);
            if ((date !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(date))
                || !Number.isInteger(selectedExam) || selectedExam < 1) {
                window.alert('Vui lòng chọn ngày và bài kiểm tra hợp lệ.');
                return;
            }
            if (scoresWaitingForDate.size && !date) {
                setStatus('Chọn ngày kiểm tra để lưu điểm', false);
                return;
            }
            if (scoresWaitingForDate.size && selectedExam !== Number(examNumber)) {
                setStatus('Hãy chọn ngày cho bài kiểm tra hiện tại trước khi chuyển bài.', false);
                return;
            }

            const scoreInputs = [...scoreForm.querySelectorAll('.score-input')];
            scoreInputs.forEach(input => { input.disabled = true; });
            try {
                await flushAndWaitForSaves();
                const body = new URLSearchParams({
                    nien_khoa: yearId,
                    id_lop: classId,
                    bai_kiem_tra: String(selectedExam),
                    ngay_kiem_tra: date
                });
                const response = await fetch('/glv/kiem-tra/update-date', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body
                });
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || 'Không thể cập nhật ngày kiểm tra.');
                }
                if (dateInput) dateInput.value = date;
                if (hiddenDateInput) hiddenDateInput.value = date;
                const mobileDateInput = document.getElementById('test-date-mobile');
                if (mobileDateInput) mobileDateInput.value = date;
                await Promise.all([...scoresWaitingForDate].map(async input => {
                    await persistScore(input);
                    scoresWaitingForDate.delete(input);
                    lockManager.release(input);
                }));

                if (selectedExam !== Number(examNumber) || result.updatedCount > 0) {
                    const nextUrl = new URL(window.location.href);
                    nextUrl.searchParams.set('nien_khoa', yearId);
                    nextUrl.searchParams.set('id_lop', classId);
                    nextUrl.searchParams.set('bai_kiem_tra', String(selectedExam));
                    if (result.updatedCount > 0) {
                        nextUrl.searchParams.delete('ngay_kiem_tra');
                    } else {
                        nextUrl.searchParams.set('ngay_kiem_tra', date);
                    }
                    window.location.assign(nextUrl);
                    return;
                }

                if (dateInput) dateInput.value = date;
                if (hiddenDateInput) hiddenDateInput.value = date;
                updateScoreLayout();
            } catch (error) {
                window.alert(error.message || 'Không thể cập nhật ngày kiểm tra.');
            } finally {
                scoreInputs.forEach(input => { input.disabled = false; });
                updateScoreLayout();
            }
        });

        const examSelector = document.getElementById('test-number');
        examSelector?.addEventListener('change', async () => {
            if (scoresWaitingForDate.size) {
                examSelector.value = examNumber;
                if (dateInput) dateInput.disabled = false;
                const mobileExamSelector = document.getElementById('test-number-mobile');
                if (mobileExamSelector) mobileExamSelector.value = examNumber;
                setStatus('Hãy chọn ngày cho bài kiểm tra hiện tại trước khi chuyển bài.', false);
                return;
            }
            try {
                await flushAndWaitForSaves();
                examSelector.form.submit();
            } catch (error) {
                setStatus(error.message || 'Không thể lưu điểm trước khi chuyển bài.', false);
            }
        });

        scoreForm.addEventListener('submit', event => {
            event.preventDefault();
            flushAndWaitForSaves().catch(error => {
                setStatus(error.message || 'Không thể lưu điểm trước khi rời trang.', false);
            });
        });
    }

    const openButton = document.getElementById('open-exam-export');
    const exportModal = document.getElementById('exam-export-modal');
    const fromSelect = document.getElementById('exam-export-from');
    const toSelect = document.getElementById('exam-export-to');
    const confirmButton = document.getElementById('confirm-exam-export');
    const rangeHint = document.getElementById('exam-export-range-hint');
    if (!openButton || !exportModal || !fromSelect || !toSelect || !confirmButton) return;

    const updateExamRange = (changedSelect) => {
        const fromExam = Number(fromSelect.value);
        const toExam = Number(toSelect.value);
        if (toExam < fromExam) {
            if (changedSelect === fromSelect) {
                toSelect.value = fromSelect.value;
            } else {
                fromSelect.value = toSelect.value;
            }
        }
        const selectedFrom = Number(fromSelect.value);
        const selectedTo = Number(toSelect.value);
        [...toSelect.options].forEach(option => {
            const examNumber = Number(option.value);
            option.disabled = examNumber < selectedFrom;
        });
        [...fromSelect.options].forEach(option => {
            option.disabled = Number(option.value) > selectedTo;
        });
        rangeHint.textContent = `Đã chọn ${selectedTo - selectedFrom + 1} bài; niên khóa có ${Number(openButton.dataset.examCount)} bài kiểm tra.`;
    };

    fromSelect.addEventListener('change', () => updateExamRange(fromSelect));
    toSelect.addEventListener('change', () => updateExamRange(toSelect));
    updateExamRange(fromSelect);

    exportModal.querySelectorAll('[data-close-exam-export]').forEach(button => {
        button.addEventListener('click', () => exportModal.close());
    });
    openButton.addEventListener('click', () => exportModal.showModal());

    confirmButton.addEventListener('click', async () => {
        const classId = Number(openButton.dataset.classId);
        const fromExam = Number(fromSelect.value);
        const toExam = Number(toSelect.value);
        if (!Number.isInteger(classId) || classId < 1
            || !Number.isInteger(fromExam) || !Number.isInteger(toExam)
            || fromExam < 1 || toExam < fromExam
            || toExam > Number(openButton.dataset.examCount)) {
            window.alert('Vui lòng chọn khoảng bài kiểm tra hợp lệ.');
            return;
        }

        exportModal.close();
        confirmButton.disabled = true;
        try {
            await window.downloadXlsx(
                '/glv/kiem-tra/export',
                { id_lop: classId, bai_tu: fromExam, bai_den: toExam },
                'Không thể xuất file điểm kiểm tra.'
            );
        } catch (error) {
            window.alert(error.message || 'Không thể xuất file điểm kiểm tra.');
        } finally {
            confirmButton.disabled = false;
        }
    });
})();
