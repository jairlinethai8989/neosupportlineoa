'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { useLiff } from '@/hooks/useLiff';
import {
  ArrowLeft,
  Loader2,
  SendHorizontal,
  AlertCircle,
  Camera,
  CheckCircle,
  X,
} from 'lucide-react';
import { compressImage } from '@/lib/utils/imageCompression';
import { createPortalTicketAction } from '@/app/actions/portalActions';
import type { TicketImpactLevel } from '@/lib/tickets/triage';
import styles from '../portal.module.css';

const ChatAttachmentModal = React.lazy(() => import('@/components/chat/ChatAttachmentModal'));

function invalidatePortalHomeCache() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('neo_portal_home_cache_v1:')) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {
    // ignore storage errors
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

export default function CreateTicketPage() {
  const router = useRouter();
  const {
    profile,
    getIdToken,
    isReady,
    projectConfig,
    projectSubjectTypes,
    customerData: sharedCustomerData,
    setCustomerData: setSharedCustomerData,
  } = useLiff();
  const projectQuery =
    projectConfig && !projectConfig.is_default && projectConfig.slug
      ? `?project=${encodeURIComponent(projectConfig.slug)}`
      : '';
  const realProjectId =
    projectConfig?.id && projectConfig.id !== 'default-env-fallback' ? projectConfig.id : null;

  const [subject, setSubject] = useState('');
  const [urgency, setUrgency] = useState<'normal' | 'urgent'>('normal');
  const [description, setDescription] = useState('');
  const [subjectTypes, setSubjectTypes] = useState<string[]>(() =>
    projectSubjectTypes && projectSubjectTypes.length > 0
      ? projectSubjectTypes
      : ['ลบ', 'แก้ไขออเดอร์', 'แจ้ง error', 'เรื่องอื่นๆ']
  );
  const [file, setFile] = useState<File | null>(null);
  const [isAttachOpen, setIsAttachOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [customerData, setCustomerData] = useState<any>(sharedCustomerData || null);
  const [checking, setChecking] = useState<boolean>(!sharedCustomerData?.organization_id);

  const checkedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!profile?.userId || !projectConfig) return;

    // Instant fast-path: customer is already verified in shared PortalLiffContext!
    if (sharedCustomerData?.organization_id) {
      setCustomerData(sharedCustomerData);
      setChecking(false);
      return;
    }

    const checkKey = `${profile.userId}:${realProjectId || 'default'}`;
    if (checkedKeyRef.current === checkKey) return;
    checkedKeyRef.current = checkKey;

    const controller = new AbortController();
    let cancelled = false;
    async function checkCustomer() {
      try {
        const res = await fetch('/api/portal/bootstrap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lineUserId: profile?.userId,
            idToken: getIdToken(),
            projectId: realProjectId,
            projectSlug: projectConfig?.slug || null,
            mode: 'customer_only',
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error('ไม่สามารถตรวจสอบข้อมูลผู้ใช้งานได้');
        }
        const bootstrap = (await res.json()) as { customer?: any };
        if (cancelled) return;

        const customer = bootstrap.customer as any;
        if (!customer || !customer.organization_id) {
          router.push(`/portal${projectQuery}`);
        } else {
          setCustomerData(customer);
          setSharedCustomerData(customer);
          const subjects = projectSubjectTypes || [];
          setSubjectTypes(
            subjects.length > 0 ? subjects : ['ลบ', 'แก้ไขออเดอร์', 'แจ้ง error', 'เรื่องอื่นๆ']
          );
        }
      } catch (err: any) {
        if (!cancelled && err?.name !== 'AbortError') {
          console.error('Portal create bootstrap error:', err);
          setError('ไม่สามารถตรวจสอบข้อมูลผู้ใช้งานได้ กรุณาลองใหม่อีกครั้ง');
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    }
    void checkCustomer();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    profile?.userId,
    getIdToken,
    projectConfig,
    projectQuery,
    projectSubjectTypes,
    realProjectId,
    router,
    sharedCustomerData,
    setSharedCustomerData,
  ]);

  // Keep subject options in sync if projectSubjectTypes finishes updating after initial check
  useEffect(() => {
    if (projectSubjectTypes && projectSubjectTypes.length > 0) {
      setSubjectTypes(projectSubjectTypes);
    }
  }, [projectSubjectTypes]);

  const accentStyle = projectConfig?.primary_color
    ? ({ '--portal-accent': projectConfig.primary_color } as React.CSSProperties)
    : undefined;

  if (!isReady || checking) {
    return (
      <div className={styles.loadingCenter} style={accentStyle} role="status" aria-label="กำลังตรวจสอบข้อมูล">
        <Loader2 className={styles.spin} size={32} aria-hidden="true" />
      </div>
    );
  }

  if (!customerData) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (!subject.trim()) {
      setError('กรุณาเลือกหัวข้อปัญหา');
      return;
    }
    if (!description.trim()) {
      setError('กรุณาระบุรายละเอียดปัญหา');
      return;
    }

    setSubmitting(true);
    setError('');

    try {
      let attachmentUrl: string | null = null;
      if (file) {
        let fileToUpload: File | Blob = file;
        let contentType = file.type || 'image/jpeg';
        let ext = file.name.split('.').pop() || 'jpg';

        if (contentType.startsWith('image/')) {
          try {
            const compressed = await withTimeout(
              compressImage(file, { quality: 0.8 }),
              6000,
              'บีบอัดรูปภาพใช้เวลานานเกินไป'
            );
            fileToUpload = compressed;
            contentType = compressed.type || 'image/webp';
            ext = contentType === 'image/jpeg' ? 'jpg' : 'webp';
          } catch (err) {
            console.warn('Portal create compression skipped, uploading original file:', err);
          }
        }

        const { supabase } = await import('@/lib/supabase');
        const fileName = `portal_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;
        const { error: uploadError } = await withTimeout(
          supabase.storage.from('chat_media').upload(fileName, fileToUpload, { contentType }),
          15000,
          'อัปโหลดรูปภาพหมดเวลา กรุณาลองใหม่อีกครั้ง'
        );

        if (uploadError) {
          console.warn('Portal attachment upload failed:', uploadError);
        } else {
          const {
            data: { publicUrl },
          } = supabase.storage.from('chat_media').getPublicUrl(fileName);
          attachmentUrl = publicUrl;
        }
      }

      const impactLevel: TicketImpactLevel = urgency === 'urgent' ? 'major' : 'minor';

      const { ticket: createdTicket } = await withTimeout(
        createPortalTicketAction({
          lineUserId: profile?.userId || null,
          idToken: getIdToken(),
          projectId: realProjectId,
          projectSlug: projectConfig?.slug || null,
          subject: subject.trim(),
          description: description.trim(),
          attachmentUrl,
          impactLevel,
          impactDescription: null,
          workgroupCategory: 'uncategorized',
        }),
        25000,
        'การส่งใบแจ้งงานใช้เวลานานเกินไป กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
      );

      if (!createdTicket?.id) {
        throw new Error('ไม่สามารถสร้างใบงานได้ กรุณาลองใหม่อีกครั้ง');
      }

      invalidatePortalHomeCache();
      router.replace(`/portal/tickets/${createdTicket.id}${projectQuery}`);
    } catch (err: any) {
      setError(err?.message || 'ไม่สามารถส่งใบแจ้งงานได้ กรุณาลองใหม่อีกครั้ง');
      setSubmitting(false);
    }
  };

  const subjectInvalid = Boolean(error) && !subject.trim();
  const descriptionInvalid = Boolean(error) && Boolean(subject.trim()) && !description.trim();

  return (
    <div className={styles.root} style={accentStyle}>
      <div className={styles.pageBar}>
        <button
          type="button"
          onClick={() => router.push(`/portal${projectQuery}`)}
          className={styles.iconBtn}
          aria-label="กลับหน้าหลัก"
        >
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <h1 className={styles.pageBarTitle}>แจ้งปัญหา / เปิดใบงานใหม่</h1>
        <span aria-hidden="true" />
      </div>

      <form onSubmit={handleSubmit} className={styles.form} noValidate>
        {error && (
          <div className={clsx(styles.notice, styles.noticeError)} role="alert">
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Step 1: Subject + 1.1 Urgency */}
        <section className={styles.card} aria-labelledby="step-subject-title">
          <div className={styles.formStepHead}>
            <span className={styles.formStepNo} aria-hidden="true">
              1
            </span>
            <h2 id="step-subject-title" className={styles.formStepTitle}>
              เลือกหัวข้อปัญหา
            </h2>
          </div>

          <div className={styles.field}>
            <label htmlFor="ticket-subject" className={styles.label}>
              หัวข้อปัญหา<span className={styles.required}>*</span>
            </label>
            <select
              id="ticket-subject"
              name="subject"
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                if (error) setError('');
              }}
              aria-invalid={subjectInvalid}
              className={clsx(styles.select, subjectInvalid && styles.invalid)}
              required
            >
              <option value="">เลือกหัวข้อปัญหา...</option>
              {subjectTypes.map((t, idx) => (
                <option key={idx} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.field} style={{ marginTop: '14px' }}>
            <span className={styles.label}>ระดับความเร่งด่วน</span>
            <div
              style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}
              role="radiogroup"
              aria-label="ระดับความเร่งด่วน"
            >
              <button
                type="button"
                role="radio"
                aria-checked={urgency === 'normal'}
                onClick={() => setUrgency('normal')}
                style={{
                  minHeight: '46px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border:
                    urgency === 'normal'
                      ? '2px solid var(--pt-accent, #1d4ed8)'
                      : '1px solid var(--pt-border-strong, #cbd5e1)',
                  background:
                    urgency === 'normal'
                      ? 'var(--pt-accent-soft, rgba(29, 78, 216, 0.09))'
                      : 'var(--pt-surface, #ffffff)',
                  color:
                    urgency === 'normal'
                      ? 'var(--pt-accent, #1d4ed8)'
                      : 'var(--pt-text, #0f172a)',
                  fontWeight: 700,
                  fontSize: '15px',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                ปกติ
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={urgency === 'urgent'}
                onClick={() => setUrgency('urgent')}
                style={{
                  minHeight: '46px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border:
                    urgency === 'urgent'
                      ? '2px solid #dc2626'
                      : '1px solid var(--pt-border-strong, #cbd5e1)',
                  background:
                    urgency === 'urgent' ? '#fef2f2' : 'var(--pt-surface, #ffffff)',
                  color: urgency === 'urgent' ? '#dc2626' : 'var(--pt-text, #0f172a)',
                  fontWeight: 700,
                  fontSize: '15px',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                ด่วน
              </button>
            </div>
          </div>
        </section>

        {/* Step 2: Problem Details */}
        <section className={styles.card} aria-labelledby="step-detail-title">
          <div className={styles.formStepHead}>
            <span className={styles.formStepNo} aria-hidden="true">
              2
            </span>
            <h2 id="step-detail-title" className={styles.formStepTitle}>
              รายละเอียดปัญหา
            </h2>
          </div>

          <div className={styles.field}>
            <label htmlFor="ticket-description" className={styles.label}>
              รายละเอียดปัญหา<span className={styles.required}>*</span>
            </label>
            <textarea
              id="ticket-description"
              name="description"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                if (error) setError('');
              }}
              placeholder="แจ้งรายละเอียดของปัญหา ขั้นตอนที่พบ หรือข้อความแจ้งเตือน..."
              aria-invalid={descriptionInvalid}
              className={clsx(styles.textarea, descriptionInvalid && styles.invalid)}
              required
            />
          </div>
        </section>

        {/* Step 3: Attach Image (optional) */}
        <section className={styles.card} aria-labelledby="step-attach-title">
          <div className={styles.formStepHead}>
            <span className={styles.formStepNo} aria-hidden="true">
              3
            </span>
            <h2 id="step-attach-title" className={styles.formStepTitle}>
              แนบรูปภาพ (ถ้ามี)
            </h2>
          </div>

          <div className={styles.field}>
            <button
              type="button"
              onClick={() => setIsAttachOpen(true)}
              className={clsx(styles.attachBtn, file && styles.attachBtnDone)}
            >
              {file ? <CheckCircle size={20} aria-hidden="true" /> : <Camera size={20} aria-hidden="true" />}
              <span>{file ? `แนบรูปภาพแล้ว: ${file.name}` : 'ถ่ายรูป หรือ เลือกรูปภาพ'}</span>
            </button>
            {file && (
              <button
                type="button"
                onClick={() => setFile(null)}
                className={clsx(styles.btn, styles.btnSecondary)}
              >
                <X size={18} aria-hidden="true" />
                ลบรูปภาพที่แนบ
              </button>
            )}
          </div>
        </section>

        <button
          type="submit"
          disabled={submitting}
          className={clsx(styles.btn, styles.btnPrimary, styles.btnBlock)}
        >
          {submitting ? (
            <>
              <Loader2 className={styles.spin} size={20} aria-hidden="true" />
              กำลังส่งใบแจ้งงาน...
            </>
          ) : (
            <>
              <SendHorizontal size={20} aria-hidden="true" />
              ส่งใบแจ้งงาน
            </>
          )}
        </button>
      </form>

      <React.Suspense fallback={null}>
        <ChatAttachmentModal
          isOpen={isAttachOpen}
          onClose={() => setIsAttachOpen(false)}
          onConfirm={(f) => {
            setFile(f);
            setIsAttachOpen(false);
          }}
          onImageSelect={(dataUrl) => {
            fetch(dataUrl)
              .then((res) => res.blob())
              .then((blob) => {
                const f = new File([blob], `cam_${Date.now()}.jpg`, { type: 'image/jpeg' });
                setFile(f);
                setIsAttachOpen(false);
              });
          }}
        />
      </React.Suspense>
    </div>
  );
}
