// Shared Authentication, Route Guard, and Logout Helpers for WTOIS

function getLoginUrl() {
    const normalizedPath = window.location.pathname.replace(/\\/g, '/');
    if (
        normalizedPath.includes('/applicant/') ||
        normalizedPath.includes('/employee/') ||
        normalizedPath.includes('/admin/')
    ) {
        return '../login.html';
    }
    return 'login.html';
}

function getDashboardUrl(accountType) {
    const normalizedPath = window.location.pathname.replace(/\\/g, '/');
    const inSubfolder =
        normalizedPath.includes('/applicant/') ||
        normalizedPath.includes('/employee/') ||
        normalizedPath.includes('/admin/');

    const prefix = inSubfolder ? '../' : '';

    if (accountType === 'ADMIN') return `${prefix}admin/employees.html`;
    if (accountType === 'EMPLOYEE') return `${prefix}employee/dashboard.html`;
    return `${prefix}applicant/dashboard.html`;
}

async function logout() {
    try {
        await supabase.auth.signOut();
    } catch (err) {
        console.error('Sign out error:', err);
    } finally {
        window.location.href = getLoginUrl();
    }
}

async function checkAuthAndRoute() {
    const loginUrl = getLoginUrl();

    const { data: { session }, error } = await supabase.auth.getSession();
    if (error || !session || !session.user) {
        window.location.href = loginUrl;
        return null;
    }

    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, account_type, assigned_office, first_name, middle_name, last_name, email, account_status')
        .eq('id', session.user.id)
        .single();

    if (profileError || !profile) {
        await supabase.auth.signOut();
        window.location.href = loginUrl;
        return null;
    }

    if (profile.account_status && profile.account_status.toUpperCase() !== 'ACTIVE') {
        alert('Your account is currently inactive. Please contact the LGU Administrator.');
        await supabase.auth.signOut();
        window.location.href = loginUrl;
        return null;
    }

    const accountType = String(profile.account_type || 'APPLICANT').toUpperCase();
    const assignedOffice = String(profile.assigned_office || 'UNASSIGNED').toUpperCase();
    const path = window.location.pathname.replace(/\\/g, '/').toLowerCase();

    // 1. Enforce portal separation by account_type
    if (path.includes('/admin/') && accountType !== 'ADMIN') {
        window.location.href = getDashboardUrl(accountType);
        return null;
    }

    if (path.includes('/employee/') && !['EMPLOYEE', 'ADMIN'].includes(accountType)) {
        window.location.href = getDashboardUrl(accountType);
        return null;
    }

    if (path.includes('/applicant/') && accountType !== 'APPLICANT') {
        window.location.href = getDashboardUrl(accountType);
        return null;
    }

    // 2. Block ADMIN from intervening in workflow processing pages
    const processingPages = ['review.html', 'inspection.html', 'payment.html', 'approval.html'];
    if (accountType === 'ADMIN' && processingPages.some(page => path.endsWith(page))) {
        alert('Admin accounts do not process applications directly. Redirecting to Admin Console.');
        window.location.href = '../admin/employees.html';
        return null;
    }

    // 3. Enforce per-office restrictions on EMPLOYEE accounts
    if (accountType === 'EMPLOYEE') {
        const pageOfficeMap = {
            'review.html': 'TFRB',
            'inspection.html': 'CTMO',
            'payment.html': 'CTO',
            'approval.html': 'CMO'
        };
        for (const [pageName, requiredOffice] of Object.entries(pageOfficeMap)) {
            if (path.endsWith(pageName) && assignedOffice !== requiredOffice) {
                alert(`Access denied: Only ${requiredOffice} staff can access this module.`);
                window.location.href = 'dashboard.html';
                return null;
            }
        }
    }

    // 4. On employee pages, show "← Admin Console" button ONLY to ADMIN (never to EMPLOYEE)
    if (accountType === 'ADMIN' && path.includes('/employee/')) {
        const navRight = document.querySelector('.navbar .d-flex');
        if (navRight && !document.getElementById('btnBackToAdmin')) {
            const backBtn = document.createElement('a');
            backBtn.id = 'btnBackToAdmin';
            backBtn.href = '../admin/employees.html';
            backBtn.className = 'btn btn-warning btn-sm fw-bold';
            backBtn.innerHTML = '<i class="bi bi-shield-lock-fill"></i> ← Admin Console';
            navRight.prepend(backBtn);
        }
    }

    return { session, user: session.user, profile };
}

// Automatically attach logout handler to any #btnLogout or [data-logout] button
document.addEventListener('DOMContentLoaded', () => {
    const logoutButtons = document.querySelectorAll('#btnLogout, [data-logout]');
    logoutButtons.forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            logout();
        });
    });
});