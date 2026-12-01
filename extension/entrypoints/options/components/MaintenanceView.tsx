/** @jsxImportSource react */
import * as React from 'react';
import {
  Badge,
  Button,
  Dialog,
  IconButton,
  NumberInput,
  Pagination,
  Placeholder,
  Segmented,
  Select,
  SettingRow,
  TableMarkup,
} from '@robert-stackflow/oneui';
import { ChevronRight, Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import type { DiagnosticEvent } from '@/lib/schema';

type Entry = { event: DiagnosticEvent; time: string; fullTime: string; level: string };
type Option = { label: string; value: string };
type Props = {
  t(key: string): string;
  entries: Entry[];
  total: number;
  pageSize: number;
  page: number;
  setPage(value: number): void;
  level: string;
  levels: Option[];
  setLevel(value: string): void;
  code: string;
  codes: Option[];
  setCode(value: string): void;
  limit: number;
  minLimit: number;
  maxLimit: number;
  setLimit(value: number): void;
  resetConfirm: boolean;
  clearCountdown: number;
  exportBackup(): void;
  importBackup(): void;
  reset(): void;
  exportLog(): void;
  clear(): void;
};
const tones = { info: 'neutral', warn: 'warning', error: 'danger' } as const;

export function MaintenanceView(p: Props) {
  const { t } = p;
  const [detail, setDetail] = React.useState<Entry | null>(null);
  const backup = t('options_settings_backup_title'),
    diagnostics = t('options_section_diagnostics');
  const limit = t('options_diagnostics_log_entry_limit'),
    eventType = t('options_diagnostics_filter_code');
  return (
    <div className="preference-groups maintenance">
      <section>
        <h3>{backup}</h3>
        <div className="preference-group maintenance-backup">
          <div className="connector-actions">
            <Button size="small" onClick={p.exportBackup}>
              <Download size={15} />
              {t('options_settings_backup_export')}
            </Button>
            <Button size="small" onClick={p.importBackup}>
              <Upload size={15} />
              {t('options_settings_backup_import')}
            </Button>
          </div>
          <Button size="small" variant={p.resetConfirm ? 'danger' : 'ghost'} onClick={p.reset}>
            <RotateCcw size={15} />
            {t(p.resetConfirm ? 'options_factory_reset_confirm' : 'options_factory_reset_button')}
          </Button>
        </div>
      </section>
      <section>
        <h3>{diagnostics}</h3>
        <div className="preference-group">
          <SettingRow
            className="preference-row"
            title={limit}
            controlWidth={148}
            controlId="log-limit"
          >
            <NumberInput
              id="log-limit"
              label={limit}
              value={p.limit}
              unit={t('options_diagnostics_entries_suffix')}
              min={p.minLimit}
              max={p.maxLimit}
              step={10}
              onChange={p.setLimit}
            />
          </SettingRow>
          <div className="diagnostic-tools">
            <Segmented
              label={diagnostics}
              value={p.level}
              options={p.levels}
              onChange={p.setLevel}
            />
            <Select
              label={eventType}
              value={p.code}
              options={[{ label: eventType, value: '' }, ...p.codes]}
              onChange={p.setCode}
            />
            <div className="connector-actions log-actions">
              <IconButton
                label={t('options_diagnostics_export')}
                size="small"
                onClick={p.exportLog}
              >
                <Download size={16} />
              </IconButton>
              {p.clearCountdown ? (
                <Button size="small" variant="danger" onClick={p.clear}>
                  {t('options_diagnostics_clear_confirm')} ({p.clearCountdown})
                </Button>
              ) : (
                <IconButton label={t('options_diagnostics_clear')} size="small" onClick={p.clear}>
                  <Trash2 size={16} />
                </IconButton>
              )}
            </div>
          </div>
          {p.entries.length ? (
            <>
              <TableMarkup
                className="diagnostic-table"
                density="compact"
                hoverable
                aria-label={diagnostics}
              >
                <thead>
                  <tr>
                    <th>{t('options_diagnostics_column_time')}</th>
                    <th>{t('options_diagnostics_column_level')}</th>
                    <th>{t('options_diagnostics_column_event')}</th>
                    <th>{t('options_diagnostics_column_message')}</th>
                    <th aria-label={t('options_diagnostics_view_details')} />
                  </tr>
                </thead>
                <tbody>
                  {p.entries.map((row) => (
                    <tr key={row.event.id}>
                      <td>
                        <time title={row.fullTime} dateTime={new Date(row.event.ts).toISOString()}>
                          {row.time}
                        </time>
                      </td>
                      <td>
                        <Badge tone={tones[row.event.level]}>{row.level}</Badge>
                      </td>
                      <td title={row.event.code}>
                        <span>{row.event.code}</span>
                      </td>
                      <td title={row.event.message}>{row.event.message}</td>
                      <td>
                        <IconButton
                          size="small"
                          label={t('options_diagnostics_view_details')}
                          onClick={() => setDetail(row)}
                        >
                          <ChevronRight size={15} />
                        </IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableMarkup>
              {p.total > p.pageSize && (
                <Pagination
                  compact
                  size="small"
                  showJump={false}
                  page={p.page}
                  pageSize={p.pageSize}
                  total={p.total}
                  onPageChange={p.setPage}
                  previousLabel={t('rules_previous')}
                  nextLabel={t('rules_next')}
                />
              )}
            </>
          ) : (
            <Placeholder variant="empty" title={t('options_diagnostics_empty')} />
          )}
        </div>
      </section>
      {detail && (
        <Dialog
          open
          title={t('options_diagnostics_details_title')}
          size="small"
          onClose={() => setDetail(null)}
        >
          <div className="diagnostic-details">
            <div className="connector-actions">
              <Badge tone={tones[detail.event.level]}>{detail.level}</Badge>
              <time>{detail.fullTime}</time>
            </div>
            <strong>{detail.event.code}</strong>
            <p>{detail.event.message}</p>
            {Object.entries(detail.event.context || {}).map(([label, value]) => (
              <SettingRow key={label} title={label}>
                <span>{String(value)}</span>
              </SettingRow>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}
