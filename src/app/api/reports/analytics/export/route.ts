import { NextResponse } from 'next/server';
import writeXlsxFile from 'write-excel-file/node';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { recordsToSheetData } from '@/lib/utils/xlsxData';

export const runtime = 'nodejs';

function parseDateTimeParam(value: string | null): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const start = parseDateTimeParam(searchParams.get('start'));
    const end = parseDateTimeParam(searchParams.get('end'));

    if (!start || !end) {
      return NextResponse.json({ error: 'Invalid date range.' }, { status: 400 });
    }

    const supabaseServer = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabaseServer.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data, error } = await supabaseAdmin
      .from('tickets')
      .select('ticket_no,subject,status,priority,created_at')
      .gte('created_at', start)
      .lte('created_at', end)
      .order('created_at', { ascending: false });

    if (error) throw new Error(error.message);

    const rows = (data || []).map((ticket) => ({
      'No.': ticket.ticket_no || '',
      Subject: ticket.subject || '',
      Status: ticket.status || '',
      Priority: ticket.priority || '',
      Created: ticket.created_at ? new Date(ticket.created_at).toLocaleDateString('th-TH') : '',
    }));

    const sheetData = recordsToSheetData(rows, ['No.', 'Subject', 'Status', 'Priority', 'Created']);
    const buffer = await writeXlsxFile(sheetData, { sheet: 'Analytics Report' }).toBuffer();

    return new NextResponse(buffer as unknown as BodyInit, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Analytics_Report.xlsx"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error: unknown) {
    console.error('[reports/analytics/export]', error);
    return NextResponse.json({ error: 'ไม่สามารถสร้างไฟล์รายงาน Excel ได้' }, { status: 500 });
  }
}
