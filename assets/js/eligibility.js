const TERMINAL_APP_STATUSES = ['APPROVED', 'REJECTED', 'CANCELLED', 'INSPECTION_FAILED', 'EXPIRED'];

function isOperatorAccount(profile) {
    if (!profile) return false;
    return String(profile.account_type || '').toUpperCase() === 'APPLICANT';
}

async function getApplicantEligibilityState(userId) {
    // Auto-reset any stalled applications back to SUBMITTED (TFRB) before checking eligibility
    await supabase.rpc('sync_expired_applications');

    const [
        { data: profile, error: profErr },
        { data: mtops, error: mtopErr },
        { data: apps, error: appErr }
    ] = await Promise.all([
        supabase
            .from('profiles')
            .select('id, account_type, first_name, middle_name, last_name, suffix')
            .eq('id', userId)
            .maybeSingle(),
        supabase
            .from('mtop_records')
            .select('id, mtop_number, issue_date, expiration_date, status, previous_mtop_id, vehicle_id, created_at')
            .eq('applicant_id', userId)
            .order('created_at', { ascending: false }),
        supabase
            .from('applications')
            .select('id, application_number, transaction_type, current_status, previous_mtop_id, submitted_at, stage_deadline_at, reset_count')
            .eq('applicant_id', userId)
            .order('submitted_at', { ascending: false })
    ]);

    if (profErr) throw new Error(profErr.message);
    if (mtopErr) throw new Error(mtopErr.message);
    if (appErr) throw new Error(appErr.message);

    const isOperator = isOperatorAccount(profile);
    const allMtops = mtops || [];
    const allApps = apps || [];

    if (!isOperator) {
        const msg = 'Only registered franchise operators can submit MTOP applications, renewals, or droppings.';
        return {
            isOperator: false,
            profile: profile || null,
            allMtops,
            allApps,
            activeMtop: null,
            inFlightApps: [],
            canApplyNew: false,
            newBlockedReason: msg,
            eligibleRenewalMtops: [],
            canRenew: false,
            renewBlockedReason: msg,
            eligibleDroppingMtops: [],
            canDrop: false,
            dropBlockedReason: msg
        };
    }

    const activeMtop = allMtops.find(m => (m.status || '').toUpperCase() === 'ACTIVE') || null;
    const inFlightApps = allApps.filter(a => !TERMINAL_APP_STATUSES.includes((a.current_status || '').toUpperCase()));
    const inFlightMtopIds = new Set(
        inFlightApps
            .map(a => a.previous_mtop_id)
            .filter(Boolean)
    );

    let canApplyNew = true;
    let newBlockedReason = '';
    if (activeMtop) {
        canApplyNew = false;
        newBlockedReason = `You currently have an ACTIVE MTOP franchise (${activeMtop.mtop_number}). Use MTOP Renewal or Drop MTOP instead of submitting a New MTOP application.`;
    } else if (inFlightApps.length > 0) {
        const latestInFlight = inFlightApps[0];
        const deadlineNote = latestInFlight.stage_deadline_at
            ? ` — proceed to the next office by ${new Date(latestInFlight.stage_deadline_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} or the application will expire`
            : '';
        canApplyNew = false;
        newBlockedReason = `You already have an in-process ${latestInFlight.transaction_type} application (${latestInFlight.application_number}, status: ${latestInFlight.current_status}${deadlineNote}).`;
    }

    const eligibleRenewalMtops = allMtops.filter(m => {
        const st = (m.status || '').toUpperCase();
        if (st === 'DROPPED' || st === 'RENEWED') return false;
        if (inFlightMtopIds.has(m.id)) return false;
        return st === 'EXPIRED' || st === 'ACTIVE';
    });

    let canRenew = eligibleRenewalMtops.length > 0;
    let renewBlockedReason = '';
    if (!canRenew) {
        if (inFlightApps.some(a => (a.transaction_type || '').toUpperCase() === 'DROPPING')) {
            renewBlockedReason = 'MTOP Renewal is unavailable while a Dropping request is in process.';
        } else if (allMtops.some(m => (m.status || '').toUpperCase() === 'DROPPED') && !activeMtop) {
            renewBlockedReason = 'A DROPPED MTOP franchise cannot be renewed.';
        } else if (inFlightApps.some(a => (a.transaction_type || '').toUpperCase() === 'RENEWAL')) {
            renewBlockedReason = 'You already have an MTOP Renewal application currently in process.';
        } else {
            renewBlockedReason = 'You have no eligible MTOP franchise available for renewal.';
        }
    }

    const eligibleDroppingMtops = allMtops.filter(m => {
        const st = (m.status || '').toUpperCase();
        if (st !== 'ACTIVE' && st !== 'EXPIRED') return false;
        if (inFlightMtopIds.has(m.id)) return false;
        return true;
    });

    let canDrop = eligibleDroppingMtops.length > 0;
    let dropBlockedReason = '';
    if (!canDrop) {
        if (inFlightApps.some(a => (a.transaction_type || '').toUpperCase() === 'DROPPING')) {
            dropBlockedReason = 'You already have an MTOP Dropping request in process.';
        } else if (allMtops.some(m => (m.status || '').toUpperCase() === 'DROPPED') && !activeMtop) {
            dropBlockedReason = 'Your franchise is already DROPPED.';
        } else {
            dropBlockedReason = 'You have no ACTIVE or EXPIRED MTOP franchise eligible for dropping.';
        }
    }

    return {
        isOperator: true,
        profile: profile || null,
        allMtops,
        allApps,
        activeMtop,
        inFlightApps,
        canApplyNew,
        newBlockedReason,
        eligibleRenewalMtops,
        canRenew,
        renewBlockedReason,
        eligibleDroppingMtops,
        canDrop,
        dropBlockedReason
    };
}