import { describe, expect, it } from 'vitest';
import { getPortalTicketProgress } from './ticketProgress';

describe('getPortalTicketProgress', () => {
  it('shows unclaimed New ticket at step 1 with explicit unclaimed/unclosed answers', () => {
    const p = getPortalTicketProgress({ status: 'New', assigned_agent_id: null });
    expect(p.stepIndex).toBe(1);
    expect(p.badgeLabel).toBe('รอรับงาน');
    expect(p.claimed.done).toBe(false);
    expect(p.claimed.label).toBe('ยังไม่รับงาน');
    expect(p.issueState.hasBlocker).toBe(false);
    expect(p.closureState.isClosed).toBe(false);
  });

  it('shows In Progress ticket with agent at step 2 as claimed and progressing normally', () => {
    const p = getPortalTicketProgress({
      status: 'In Progress',
      assigned_agent_id: 'agent-1',
      assigned_agent: { full_name: 'สมชาย' },
    });
    expect(p.stepIndex).toBe(2);
    expect(p.claimed.done).toBe(true);
    expect(p.claimed.label).toContain('สมชาย');
    expect(p.issueState.hasBlocker).toBe(false);
    expect(p.issueState.label).toBe('ดำเนินการปกติ');
    expect(p.closureState.isClosed).toBe(false);
  });

  it('keeps Pending ticket at step 2 with warning blocker and explicit cannot-close state', () => {
    const p = getPortalTicketProgress({
      status: 'Pending',
      assigned_agent_id: 'agent-1',
    });
    expect(p.stepIndex).toBe(2);
    expect(p.isPending).toBe(true);
    expect(p.tone).toBe('warning');
    expect(p.step2Label).toBe('ติดปัญหา');
    expect(p.issueState.hasBlocker).toBe(true);
    expect(p.closureState.isClosed).toBe(false);
    expect(p.closureState.label).toBe('ยังปิดงานไม่ได้');
  });

  it('shows Escalated ticket clearly at step 2 as handed off to specialists', () => {
    const p = getPortalTicketProgress({ status: 'Escalated', assigned_agent_id: 'agent-1' });
    expect(p.stepIndex).toBe(2);
    expect(p.isEscalated).toBe(true);
    expect(p.step2Label).toBe('ส่งต่อทีมแก้ไข');
    expect(p.claimed.done).toBe(true);
  });

  it('shows Fix Completed at step 3 awaiting verification before closure', () => {
    const p = getPortalTicketProgress({ status: 'Fix Completed', assigned_agent_id: 'agent-1' });
    expect(p.stepIndex).toBe(3);
    expect(p.isFixCompleted).toBe(true);
    expect(p.closureState.canCloseSoon).toBe(true);
    expect(p.closureState.isClosed).toBe(false);
  });

  it('shows Resolved and Closed at step 4 with completed closure state', () => {
    const resolved = getPortalTicketProgress({ status: 'Resolved', assigned_agent_id: 'agent-1' });
    expect(resolved.stepIndex).toBe(4);
    expect(resolved.isResolved).toBe(true);
    expect(resolved.closureState.isClosed).toBe(true);

    const closed = getPortalTicketProgress({ status: 'Closed', assigned_agent_id: 'agent-1' });
    expect(closed.stepIndex).toBe(4);
    expect(closed.isClosed).toBe(true);
    expect(closed.closureState.label).toBe('ปิดงานแล้ว');
  });
});
