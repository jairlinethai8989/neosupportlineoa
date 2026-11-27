export type PortalProgressTone =
  | 'neutral'
  | 'accent'
  | 'info'
  | 'warning'
  | 'danger'
  | 'success';

export interface PortalTicketProgressInput {
  status?: string | null;
  assigned_agent_id?: string | null;
  assigned_agent?: { full_name?: string | null } | null;
  resolution_summary?: string | null;
}

export interface PortalTicketProgress {
  /** 1 = รอรับงาน, 2 = รับงาน/ดำเนินการ (หรือติดปัญหา/ส่งต่อ), 3 = แก้ไขแล้วรอตรวจสอบ, 4 = ปิดงานแล้ว */
  stepIndex: 1 | 2 | 3 | 4;
  tone: PortalProgressTone;
  /** Short Thai badge for header pills and list cards */
  badgeLabel: string;
  /** Clear Thai headline for the ticket status card */
  headline: string;
  /** Plain-Thai explanation of what is happening right now */
  detail: string;
  /** Explicit answer #1: รับงานหรือยัง */
  claimed: {
    done: boolean;
    label: string;
  };
  /** Explicit answer #2: ติดปัญหาหรือเปล่า */
  issueState: {
    hasBlocker: boolean;
    tone: PortalProgressTone;
    label: string;
  };
  /** Explicit answer #3: ปิดงานได้ไหม / ปิดแล้วหรือยัง */
  closureState: {
    isClosed: boolean;
    canCloseSoon: boolean;
    tone: PortalProgressTone;
    label: string;
  };
  /** Dynamic step 2 label so Pending/Escalated are immediately visible on the stepper */
  step2Label: string;
  isPending: boolean;
  isEscalated: boolean;
  isFixCompleted: boolean;
  isResolved: boolean;
  isClosed: boolean;
  isCanceled: boolean;
}

export function getPortalTicketProgress(
  ticket: PortalTicketProgressInput | null | undefined
): PortalTicketProgress {
  const rawStatus = String(ticket?.status || '').trim().toLowerCase();
  const hasAgent = Boolean(ticket?.assigned_agent_id);
  const agentName = ticket?.assigned_agent?.full_name?.trim() || null;

  const isClosed = rawStatus === 'closed';
  const isResolved = rawStatus === 'resolved';
  const isCanceled = rawStatus === 'canceled' || rawStatus === 'cancelled';
  const isFixCompleted = rawStatus === 'fix completed';
  const isPending = rawStatus === 'pending';
  const isEscalated = rawStatus === 'escalated';
  const isClaimed =
    hasAgent ||
    rawStatus === 'assigned' ||
    rawStatus === 'in progress' ||
    isEscalated ||
    isFixCompleted ||
    isResolved ||
    isClosed;

  if (isCanceled) {
    return {
      stepIndex: 4,
      tone: 'neutral',
      badgeLabel: 'ยกเลิกใบงาน',
      headline: 'ใบงานนี้ถูกยกเลิกแล้ว',
      detail: 'ใบงานถูกยกเลิกและปิดการดำเนินการเรียบร้อยแล้ว',
      claimed: { done: hasAgent, label: hasAgent ? 'รับเรื่องแล้ว' : 'ยกเลิกก่อนรับงาน' },
      issueState: { hasBlocker: false, tone: 'neutral', label: 'ยกเลิกรายการ' },
      closureState: { isClosed: true, canCloseSoon: false, tone: 'neutral', label: 'ปิด (ยกเลิก)' },
      step2Label: 'รับงาน / แก้ไข',
      isPending: false,
      isEscalated: false,
      isFixCompleted: false,
      isResolved: false,
      isClosed: true,
      isCanceled: true,
    };
  }

  if (isClosed) {
    return {
      stepIndex: 4,
      tone: 'success',
      badgeLabel: 'ปิดงานแล้ว',
      headline: 'ปิดงานเรียบร้อยแล้ว',
      detail: agentName
        ? `ดำเนินการแก้ไขและปิดใบงานสมบูรณ์แล้ว โดยคุณ${agentName}`
        : 'ดำเนินการแก้ไขและปิดใบงานสมบูรณ์แล้ว ขอบคุณที่ใช้บริการครับ',
      claimed: { done: true, label: agentName ? `รับงานแล้ว (${agentName})` : 'รับงานแล้ว' },
      issueState: { hasBlocker: false, tone: 'success', label: 'แก้ไขเรียบร้อย' },
      closureState: { isClosed: true, canCloseSoon: true, tone: 'success', label: 'ปิดงานแล้ว' },
      step2Label: 'รับงาน / แก้ไข',
      isPending: false,
      isEscalated: false,
      isFixCompleted: false,
      isResolved: false,
      isClosed: true,
      isCanceled: false,
    };
  }

  if (isResolved) {
    return {
      stepIndex: 4,
      tone: 'success',
      badgeLabel: 'แก้ไขเสร็จสิ้น',
      headline: 'แก้ไขเสร็จสิ้น • ปิดงานได้แล้ว',
      detail: agentName
        ? `คุณ${agentName} แก้ไขปัญหาเรียบร้อยแล้ว สามารถให้คะแนนเพื่อปิดงานสมบูรณ์`
        : 'เจ้าหน้าที่แก้ไขปัญหาเรียบร้อยแล้ว สามารถให้คะแนนเพื่อปิดงานสมบูรณ์',
      claimed: { done: true, label: agentName ? `รับงานแล้ว (${agentName})` : 'รับงานแล้ว' },
      issueState: { hasBlocker: false, tone: 'success', label: 'แก้ไขเรียบร้อย' },
      closureState: { isClosed: true, canCloseSoon: true, tone: 'success', label: 'ปิดงานได้แล้ว' },
      step2Label: 'รับงาน / แก้ไข',
      isPending: false,
      isEscalated: false,
      isFixCompleted: false,
      isResolved: true,
      isClosed: false,
      isCanceled: false,
    };
  }

  if (isFixCompleted) {
    return {
      stepIndex: 3,
      tone: 'info',
      badgeLabel: 'แก้ไขแล้ว รอตรวจสอบ',
      headline: 'แก้ไขแล้ว • รอตรวจสอบก่อนปิดงาน',
      detail: 'ทีมงานดำเนินการแก้ไขเสร็จแล้ว อยู่ระหว่างตรวจเช็กความถูกต้องก่อนแจ้งปิดงาน',
      claimed: { done: true, label: agentName ? `รับงานแล้ว (${agentName})` : 'รับงานแล้ว' },
      issueState: { hasBlocker: false, tone: 'success', label: 'แก้ไขเสร็จแล้ว' },
      closureState: { isClosed: false, canCloseSoon: true, tone: 'info', label: 'รอตรวจสอบปิดงาน' },
      step2Label: 'รับงาน / แก้ไข',
      isPending: false,
      isEscalated: false,
      isFixCompleted: true,
      isResolved: false,
      isClosed: false,
      isCanceled: false,
    };
  }

  if (isPending) {
    return {
      stepIndex: 2,
      tone: 'warning',
      badgeLabel: 'ติดปัญหา / รอข้อมูล',
      headline: 'ติดปัญหาชั่วคราว • ยังปิดงานไม่ได้',
      detail:
        'งานหยุดรอชั่วคราวเนื่องจากติดปัญหาหรือรอข้อมูลเพิ่มเติมจากหน้างาน กรุณาดูข้อความแชทด้านล่าง',
      claimed: {
        done: hasAgent,
        label: hasAgent
          ? agentName
            ? `รับงานแล้ว (${agentName})`
            : 'รับงานแล้ว'
          : 'รับเรื่องไว้แล้ว',
      },
      issueState: { hasBlocker: true, tone: 'warning', label: 'ติดปัญหา / รอข้อมูล' },
      closureState: {
        isClosed: false,
        canCloseSoon: false,
        tone: 'danger',
        label: 'ยังปิดงานไม่ได้',
      },
      step2Label: 'ติดปัญหา',
      isPending: true,
      isEscalated: false,
      isFixCompleted: false,
      isResolved: false,
      isClosed: false,
      isCanceled: false,
    };
  }

  if (isEscalated) {
    return {
      stepIndex: 2,
      tone: 'info',
      badgeLabel: 'ส่งต่อทีมเชี่ยวชาญ',
      headline: 'ส่งต่อทีมผู้เชี่ยวชาญกำลังแก้ไข',
      detail: 'เจ้าหน้าที่รับเรื่องแล้ว และส่งต่อให้ทีมเทคนิคเฉพาะทางดำเนินการแก้ไขเชิงลึก',
      claimed: { done: true, label: agentName ? `รับงานแล้ว (${agentName})` : 'รับงานแล้ว' },
      issueState: { hasBlocker: true, tone: 'info', label: 'ส่งต่อทีมเทคนิค' },
      closureState: {
        isClosed: false,
        canCloseSoon: false,
        tone: 'neutral',
        label: 'ยังไม่ปิดงาน',
      },
      step2Label: 'ส่งต่อทีมแก้ไข',
      isPending: false,
      isEscalated: true,
      isFixCompleted: false,
      isResolved: false,
      isClosed: false,
      isCanceled: false,
    };
  }

  if (isClaimed) {
    return {
      stepIndex: 2,
      tone: 'accent',
      badgeLabel: 'กำลังดำเนินการ',
      headline: 'เจ้าหน้าที่รับงานแล้ว • กำลังแก้ไข',
      detail: agentName
        ? `ผู้รับผิดชอบ: คุณ${agentName} กำลังตรวจสอบและดำเนินการแก้ไขให้อยู่ครับ`
        : 'เจ้าหน้าที่รับใบงานแล้ว กำลังตรวจสอบและดำเนินการแก้ไขให้อยู่ครับ',
      claimed: { done: true, label: agentName ? `รับงานแล้ว (${agentName})` : 'รับงานแล้ว' },
      issueState: { hasBlocker: false, tone: 'accent', label: 'ดำเนินการปกติ' },
      closureState: {
        isClosed: false,
        canCloseSoon: false,
        tone: 'neutral',
        label: 'ยังไม่ปิดงาน',
      },
      step2Label: 'รับงาน / แก้ไข',
      isPending: false,
      isEscalated: false,
      isFixCompleted: false,
      isResolved: false,
      isClosed: false,
      isCanceled: false,
    };
  }

  // Default: New / Open (unclaimed)
  return {
    stepIndex: 1,
    tone: 'neutral',
    badgeLabel: 'รอรับงาน',
    headline: 'รอเจ้าหน้าที่รับงาน',
    detail: 'ระบบได้รับแจ้งปัญหาของคุณแล้ว กำลังรอเจ้าหน้าที่กดรับเรื่องเข้าดำเนินการ',
    claimed: { done: false, label: 'ยังไม่รับงาน' },
    issueState: { hasBlocker: false, tone: 'neutral', label: 'รอตรวจสอบ' },
    closureState: {
      isClosed: false,
      canCloseSoon: false,
      tone: 'neutral',
      label: 'ยังไม่ปิดงาน',
    },
    step2Label: 'รับงาน / แก้ไข',
    isPending: false,
    isEscalated: false,
    isFixCompleted: false,
    isResolved: false,
    isClosed: false,
    isCanceled: false,
  };
}
