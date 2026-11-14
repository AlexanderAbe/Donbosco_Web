document.addEventListener('DOMContentLoaded', () => {
    const formatMoney = value => (Number(value) || 0).toLocaleString('vi-VN', {
        maximumFractionDigits: 2
    });

    const setMoney = (element, value) => {
        if (!element) return;
        const adjacentCurrency = element.nextElementSibling;
        element.replaceChildren(document.createTextNode(`${formatMoney(value)} `));
        if (adjacentCurrency?.tagName === 'U') {
            adjacentCurrency.classList.toggle('hidden', value == null);
            return;
        }
        const currency = document.createElement('u');
        currency.className = 'underline underline-offset-2';
        currency.textContent = 'đ';
        element.append(currency);
    };

    const setRemainingBalance = (element, value, isSettled) => {
        if (!element) return;
        element.className = `whitespace-nowrap px-3 py-3 text-right tabular-nums ${isSettled
            ? 'font-medium text-emerald-600'
            : 'font-semibold text-amber-700'}`;
        if (isSettled) {
                element.textContent = 'Đã đóng đủ';
            return;
        }
        setMoney(element, value);
    };

    const paymentDialog = document.querySelector('#payment-dialog');
    const paymentForm = document.querySelector('#payment-form');
    const paymentAmount = paymentForm.elements.amount;
    const paymentError = paymentDialog.querySelector('[data-payment-error]');
    const cancelPaymentDialog = document.querySelector('#cancel-payment-dialog');
    const cancelPaymentForm = document.querySelector('#cancel-payment-form');
    const cancelPaymentError = cancelPaymentDialog.querySelector('[data-cancel-payment-error]');
    const drawer = document.querySelector('#history-drawer');
    const drawerPanel = drawer.querySelector('[data-drawer-panel]');
    const drawerOverlay = drawer.querySelector('[data-close-drawer]');
    const drawerPayButton = drawer.querySelector('[data-drawer-pay]');
    const socket = io();
    let paymentContext = null;
    let cancelPaymentContext = null;
    let detailsContext = null;
    let drawerRequestId = 0;

    document.querySelectorAll('[data-tuition-class]').forEach(classCard => {
        const yearId = classCard.dataset.yearId;
        const classId = classCard.dataset.classId;
        const tableRows = [...classCard.querySelectorAll('[data-student-row]')];
        const searchInput = classCard.querySelector('[data-search-students]');
        const filterButtons = [...classCard.querySelectorAll('[data-status-filter]')];
        const filterEmpty = classCard.querySelector('[data-filter-empty]');
        let currentFilter = 'all';
        const applyFilters = () => {
            const query = searchInput.value.trim().toLocaleLowerCase('vi');
            let visibleCount = 0;
            tableRows.forEach(row => {
                const matchesSearch = row.dataset.search.includes(query);
                const matchesFilter = currentFilter === 'all'
                    || row.dataset.filterState === currentFilter;
                row.classList.toggle('hidden', !(matchesSearch && matchesFilter));
                if (matchesSearch && matchesFilter) visibleCount += 1;
            });
            filterEmpty.classList.toggle('hidden', visibleCount > 0);
        };

        searchInput?.addEventListener('input', applyFilters);
        searchInput?.addEventListener('focus', () => {
            if (!window.matchMedia('(max-width: 1279px)').matches) return;
            window.setTimeout(() => {
                if (document.activeElement === searchInput) {
                    searchInput.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }, 200);
        });
        filterButtons.forEach(button => button.addEventListener('click', () => {
            currentFilter = button.dataset.statusFilter;
            filterButtons.forEach(item => {
                const active = item === button;
                item.setAttribute('aria-pressed', String(active));
                item.classList.toggle('bg-white', active);
                item.classList.toggle('text-blue-700', active);
                item.classList.toggle('shadow-sm', active);
                item.classList.toggle('text-slate-600', !active);
            });
            applyFilters();
        }));
        classCard.querySelectorAll('[data-kpi-filter]').forEach(button => {
            button.addEventListener('click', () => {
                filterButtons.find(item => item.dataset.statusFilter === button.dataset.kpiFilter)?.click();
                searchInput?.focus();
            });
        });

        const getRow = studentId => tableRows.find(row => row.dataset.studentId === String(studentId));
        const showPayment = row => {
            const due = Number(row.dataset.remaining);
            if (row.dataset.hasFee !== 'true' || due <= 0) return;
            paymentContext = {
                yearId,
                getRow,
                updateStudentRow,
                updateSummary,
                openDetails
            };
            paymentForm.elements.studentId.value = row.dataset.studentId;
            paymentDialog.querySelector('[data-payment-name]').textContent =
                row.querySelector('[data-student-name]').textContent;
            paymentDialog.querySelector('[data-payment-code]').textContent =
                row.querySelector('[data-student-code]').textContent;
            paymentDialog.querySelector('[data-payment-balance]').textContent = formatMoney(due);
            paymentAmount.max = String(due);
            paymentAmount.value = '';
            paymentForm.elements.note.value = '';
            paymentError.textContent = '';
            paymentError.classList.add('hidden');
            paymentDialog.showModal();
            paymentAmount.focus();
        };

        const updateStudentRow = student => {
            const rows = tableRows.filter(row => row.dataset.studentId === String(student.id_tn));
            if (!rows.length) return;
            const remaining = Number(student.so_tien_con_thieu) || 0;
            rows.forEach(row => {
                const isCard = row.tagName === 'ARTICLE';
                row.dataset.hasFee = String(student.hasFee);
                row.dataset.remaining = String(remaining);
                row.dataset.filterState = remaining <= 0 ? 'paid' : 'unpaid';
                row.classList.toggle('opacity-70', student.hasFee && remaining <= 0);
                setMoney(row.querySelector('[data-money="discount"]'), student.so_tien_mien_giam);
                setRemainingBalance(
                    row.querySelector('[data-money="remaining"]'),
                    remaining,
                    student.hasFee && remaining <= 0
                );

                const actions = row.querySelector('[data-student-actions]');
                actions.replaceChildren();
                const collect = document.createElement('button');
                collect.type = 'button';
                if (!student.hasFee) {
                    collect.disabled = true;
                    collect.className = isCard
                        ? 'min-h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-400 md:w-auto md:flex-1'
                        : 'rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-400';
                    collect.textContent = 'Chưa khởi tạo';
                } else if (remaining <= 0) {
                    collect.disabled = true;
                    collect.className = isCard
                        ? 'min-h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-400 md:w-auto md:flex-1'
                        : 'rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-400';
                    collect.textContent = 'Đã thu đủ';
                } else {
                    collect.className = isCard
                        ? 'min-h-10 w-full rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-600 transition hover:bg-blue-600 hover:text-white md:w-auto md:flex-1'
                        : 'rounded-md bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-600 transition hover:bg-blue-600 hover:text-white';
                    collect.textContent = 'Thu tiền';
                    collect.setAttribute('data-open-payment', '');
                }
                const details = document.createElement('button');
                details.type = 'button';
                details.className = isCard
                    ? 'min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-100 md:w-auto md:flex-1'
                    : 'rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100';
                details.textContent = 'Chi tiết';
                details.setAttribute('data-open-details', '');
                actions.append(collect, details);

                row.dataset.search = `${student.mstn || ''} ${student.ten_thieu_nhi || ''}`.toLocaleLowerCase('vi');
            });
            applyFilters();
        };

        const updateSummary = summary => {
            const completed = classCard.querySelector('[data-summary="completedCount"]');
            const total = classCard.querySelector('[data-summary="studentCount"]');
            if (completed) completed.textContent = summary.completedCount;
            if (total) total.textContent = summary.studentCount;
            setMoney(classCard.querySelector('[data-summary-money="totalDue"]'), summary.totalDue);
            setMoney(classCard.querySelector('[data-summary-money="totalPaid"]'), summary.totalPaid);
            setMoney(classCard.querySelector('[data-summary-money="totalRemaining"]'), summary.totalRemaining);
        };

        const appendHistoryItem = transaction => {
            const item = document.createElement('article');
            item.className = 'rounded-xl border border-slate-200 bg-white p-4 transition-all hover:shadow-sm';

            const top = document.createElement('div');
            top.className = 'flex items-start justify-between gap-4';
            const titleWrap = document.createElement('div');
            titleWrap.className = 'min-w-0';
            const titleLine = document.createElement('div');
            titleLine.className = 'flex flex-wrap items-center gap-2';
            const title = document.createElement('p');
            title.className = 'font-semibold text-slate-900';
            title.textContent = 'Thu học phí';
            titleLine.append(title);
            if (transaction.da_huy) {
                const cancelledBadge = document.createElement('span');
                cancelledBadge.className = 'rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-600';
                cancelledBadge.textContent = 'Đã hủy';
                titleLine.append(cancelledBadge);
            }
            const receiptCode = `HP-${String(transaction.id_lan_thu).padStart(6, '0')}`;
            const reference = document.createElement('p');
            reference.className = 'mt-1 text-xs text-slate-400';
            reference.textContent = `Mã phiếu: ${receiptCode} · ${transaction.ngay_thu}`;
            titleWrap.append(titleLine, reference);
            const amount = document.createElement('p');
            amount.className = `whitespace-nowrap text-right text-lg tabular-nums font-bold ${transaction.da_huy ? 'text-slate-400 line-through' : 'text-emerald-600'}`;
            amount.append(document.createTextNode(`${formatMoney(transaction.so_tien)} `));
            const currency = document.createElement('u');
            currency.className = 'underline underline-offset-2';
            currency.textContent = 'đ';
            amount.append(currency);
            top.append(titleWrap, amount);

            const meta = document.createElement('p');
            meta.className = 'mt-2 text-xs text-slate-500';
            meta.textContent = `Hình thức: ${transaction.hinh_thuc} · Người thu: ${transaction.nguoi_thu || '-'}`;
            item.append(top, meta);
            if (transaction.ghi_chu) {
                const note = document.createElement('p');
                note.className = 'mt-2 whitespace-pre-wrap text-xs text-slate-600';
                note.textContent = `Ghi chú: ${transaction.ghi_chu}`;
                item.append(note);
            }
            if (transaction.da_huy && transaction.ly_do_huy) {
                const cancelReason = document.createElement('p');
                cancelReason.className = 'mt-2 text-xs text-rose-600';
                cancelReason.textContent = `Lý do hủy: ${transaction.ly_do_huy}`;
                item.append(cancelReason);
            }
            if (!transaction.da_huy) {
                const actions = document.createElement('div');
                actions.className = 'mt-3 flex justify-start';
                const cancelButton = document.createElement('button');
                cancelButton.type = 'button';
                cancelButton.className = 'rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-100';
                cancelButton.dataset.cancelPayment = '';
                cancelButton.dataset.paymentId = transaction.id_lan_thu;
                cancelButton.dataset.receipt = receiptCode;
                cancelButton.textContent = 'Hủy khoản thu';
                actions.append(cancelButton);
                item.append(actions);
            }
            return item;
        };

        const openDetails = async row => {
            const studentId = row.dataset.studentId;
            detailsContext = {
                yearId,
                classId,
                studentId,
                getRow,
                showPayment,
                updateStudentRow,
                updateSummary,
                openDetails
            };
            const requestId = ++drawerRequestId;
            const historyList = drawer.querySelector('[data-history-list]');
            historyList.replaceChildren();
            const loading = document.createElement('p');
            loading.className = 'rounded-lg bg-slate-50 p-4 text-sm text-slate-500';
            loading.textContent = 'Đang tải lịch sử thu...';
            historyList.append(loading);
            drawer.classList.remove('hidden');
            drawer.setAttribute('aria-hidden', 'false');
            document.body.classList.add('overflow-hidden');
            requestAnimationFrame(() => {
                drawerOverlay.classList.remove('opacity-0');
                drawerPanel.classList.remove('translate-x-full');
            });

            try {
                const response = await fetch(
                    `/glv/hoc-phi/students/${encodeURIComponent(studentId)}/history?yearId=${encodeURIComponent(yearId)}`
                );
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Không thể tải lịch sử học phí.');
                if (requestId !== drawerRequestId) return;

                const student = data.student;
                drawer.querySelector('[data-drawer-saint-name]').textContent = student.ten_thanh || '-';
                drawer.querySelector('[data-drawer-name]').textContent =
                    [student.ho_va_ten_lot, student.ten].filter(Boolean).join(' ') || '-';
                drawer.querySelector('[data-drawer-code]').textContent = student.mstn || '-';
                const remaining = Number(student.id_hoc_phi
                    ? student.so_tien_con_thieu
                    : student.muc_hoc_phi) || 0;

                const amountDue = student.id_hoc_phi ? student.so_tien_can_dong : student.muc_hoc_phi;
                const discount = student.id_hoc_phi ? student.so_tien_mien_giam : 0;
                const paid = student.id_hoc_phi ? student.tong_da_thu : 0;
                setMoney(drawer.querySelector('[data-drawer-money="due"]'), amountDue);
                setMoney(drawer.querySelector('[data-drawer-money="discount"]'), discount);
                setMoney(drawer.querySelector('[data-drawer-money="paid"]'), paid);
                setMoney(drawer.querySelector('[data-drawer-money="remaining"]'), remaining);

                historyList.replaceChildren();
                if (!data.history.length) {
                    const empty = document.createElement('p');
                    empty.className = 'rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-sm text-slate-500';
                    empty.textContent = 'Chưa có giao dịch thu học phí.';
                    historyList.append(empty);
                } else {
                    data.history.forEach(transaction => historyList.append(appendHistoryItem(transaction)));
                }

                drawerPayButton.dataset.studentId = student.id_tn;
                drawerPayButton.classList.toggle('hidden', !student.id_hoc_phi || remaining <= 0);
            } catch (error) {
                if (requestId !== drawerRequestId) return;
                historyList.replaceChildren();
                const message = document.createElement('p');
                message.className = 'rounded-lg bg-red-50 p-4 text-sm text-red-700';
                message.textContent = error.message;
                historyList.append(message);
            }
        };

        classCard.addEventListener('click', event => {
            const row = event.target.closest('[data-student-row]');
            if (!row || !classCard.contains(row)) return;
            if (event.target.closest('[data-open-payment]')) showPayment(row);
            if (event.target.closest('[data-open-details]')) openDetails(row);
        });

        socket.on('tuition_payment_updated', data => {
            if (Number(data.yearId) !== Number(yearId) || String(data.classId) !== String(classId)) return;
            updateStudentRow(data.student);
            updateSummary(data.summary);
            if (
                detailsContext?.studentId === String(data.student.id_tn)
                && detailsContext.yearId === yearId
                && detailsContext.classId === classId
                && !drawer.classList.contains('hidden')
            ) {
                const row = getRow(data.student.id_tn);
                if (row) openDetails(row);
            }
        });

        socket.emit('join_hoc_phi_room', {
            yearId: Number(yearId),
            classId: Number(classId)
        }, response => {
            if (!response?.ok) {
                console.error('Không thể tham gia đồng bộ học phí realtime:', response?.error);
            }
        });
    });

    const closeDrawer = () => {
        drawerRequestId += 1;
        drawerPanel.classList.add('translate-x-full');
        drawerOverlay.classList.add('opacity-0');
        drawer.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('overflow-hidden');
        window.setTimeout(() => drawer.classList.add('hidden'), 300);
    };

    drawer.addEventListener('click', event => {
        const button = event.target.closest('[data-cancel-payment]');
        if (!button || !detailsContext) return;

        cancelPaymentContext = {
            ...detailsContext,
            paymentId: button.dataset.paymentId
        };
        cancelPaymentForm.elements.reason.value = '';
        cancelPaymentDialog.querySelector('[data-cancel-payment-label]').textContent = button.dataset.receipt;
        cancelPaymentError.textContent = '';
        cancelPaymentError.classList.add('hidden');
        cancelPaymentDialog.showModal();
        cancelPaymentForm.elements.reason.focus();
    });

    cancelPaymentDialog.querySelectorAll('[data-close-cancel-payment]').forEach(button => {
        button.addEventListener('click', () => cancelPaymentDialog.close());
    });
    cancelPaymentDialog.addEventListener('click', event => {
        if (event.target === cancelPaymentDialog) cancelPaymentDialog.close();
    });

    paymentDialog.querySelectorAll('[data-close-payment]').forEach(button => {
        button.addEventListener('click', () => paymentDialog.close());
    });
    paymentDialog.addEventListener('click', event => {
        if (event.target === paymentDialog) paymentDialog.close();
    });
    paymentForm.querySelector('[data-fill-balance]').addEventListener('click', () => {
        paymentAmount.value = paymentAmount.max;
        paymentAmount.focus();
    });
    paymentForm.addEventListener('submit', async event => {
        event.preventDefault();
        const studentId = paymentForm.elements.studentId.value;
        const submitButton = paymentForm.querySelector('[type="submit"]');
        const amount = Number(paymentAmount.value);
        if (!paymentContext
            || !Number.isFinite(amount)
            || amount <= 0
            || amount > Number(paymentAmount.max)
            || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-8) {
            paymentError.textContent = 'Số tiền thu phải lớn hơn 0, tối đa hai chữ số thập phân và không vượt số còn thiếu.';
            paymentError.classList.remove('hidden');
            return;
        }

        submitButton.disabled = true;
        paymentError.classList.add('hidden');
        try {
            const response = await fetch(`/glv/hoc-phi/students/${encodeURIComponent(studentId)}/collect`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    yearId: Number(paymentContext.yearId),
                    amount,
                    method: paymentForm.elements.method.value,
                    note: paymentForm.elements.note.value
                })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Không thể ghi nhận khoản thu.');

            paymentContext.updateStudentRow(data.student);
            paymentContext.updateSummary(data.summary);
            const context = paymentContext;
            paymentDialog.close();
            if (detailsContext && detailsContext.getRow(studentId)) {
                await context.openDetails(context.getRow(studentId));
            }
        } catch (error) {
            paymentError.textContent = error.message;
            paymentError.classList.remove('hidden');
        } finally {
            submitButton.disabled = false;
        }
    });

    cancelPaymentForm.addEventListener('submit', async event => {
        event.preventDefault();
        const context = cancelPaymentContext;
        const reason = cancelPaymentForm.elements.reason.value.trim();
        const submitButton = cancelPaymentForm.querySelector('[type="submit"]');
        if (!context || !reason) {
            cancelPaymentError.textContent = 'Vui lòng nhập lý do hủy khoản thu.';
            cancelPaymentError.classList.remove('hidden');
            return;
        }

        submitButton.disabled = true;
        cancelPaymentError.classList.add('hidden');
        try {
            const response = await fetch(
                `/glv/hoc-phi/students/${encodeURIComponent(context.studentId)}/payments/${encodeURIComponent(context.paymentId)}/cancel`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        yearId: Number(context.yearId),
                        reason
                    })
                }
            );
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Không thể hủy khoản thu.');

            context.updateStudentRow(data.student);
            context.updateSummary(data.summary);
            cancelPaymentDialog.close();
            cancelPaymentContext = null;
            const row = context.getRow(context.studentId);
            if (row) await context.openDetails(row);
        } catch (error) {
            cancelPaymentError.textContent = error.message;
            cancelPaymentError.classList.remove('hidden');
        } finally {
            submitButton.disabled = false;
        }
    });

    drawer.querySelectorAll('[data-close-drawer]').forEach(button => {
        button.addEventListener('click', closeDrawer);
    });
    drawerPayButton.addEventListener('click', () => {
        const row = detailsContext?.getRow(drawerPayButton.dataset.studentId);
        const showPayment = detailsContext?.showPayment;
        closeDrawer();
        if (row) showPayment(row);
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !drawer.classList.contains('hidden')) closeDrawer();
    });
});