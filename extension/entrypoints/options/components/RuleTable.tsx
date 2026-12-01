/** @jsxImportSource react */
import * as React from 'react';
import {
  Button,
  IconButton,
  Pagination,
  Placeholder,
  SearchField,
  Switch,
  TableMarkup,
} from '@robert-stackflow/oneui';
import { Plus, Trash2 } from 'lucide-react';
export interface RuleItem {
  id: string;
  title: string;
  kind: string;
  condition?: string;
  enabled: boolean;
}
type Props = {
  items: RuleItem[];
  name: string;
  canAdd: boolean;
  hasCondition: boolean;
  t: (key: string) => string;
  add(): void;
  edit(id: string): void;
  remove(id: string): void;
  toggle(id: string, value: boolean): void;
};
const PAGE_SIZE = 7;
export function RuleTable({
  items,
  name,
  canAdd,
  hasCondition,
  t,
  add,
  edit,
  remove,
  toggle,
}: Props) {
  const [query, setQuery] = React.useState(''),
    [requestedPage, setPage] = React.useState(1);
  const term = query.trim().toLocaleLowerCase();
  const results = items.filter((row) =>
    [row.title, row.kind, row.condition].some((v) => v?.toLocaleLowerCase().includes(term)),
  );
  const pages = Math.max(1, Math.ceil(results.length / PAGE_SIZE)),
    page = Math.min(requestedPage, pages),
    start = (page - 1) * PAGE_SIZE;
  const visible = results.slice(start, start + PAGE_SIZE);
  return (
    <div className="rules-workbench">
      <div className="rules-tools">
        <SearchField
          label={t('rules_search')}
          placeholder={t('rules_search')}
          value={query}
          onChange={(q) => {
            setQuery(q);
            setPage(1);
          }}
        />
        <Button size="small" variant="primary" disabled={!canAdd} onClick={add}>
          <Plus size={14} />
          {t('options_add_rule')}
        </Button>
      </div>
      {visible.length ? (
        <TableMarkup className="rules-table" aria-label={name} density="compact" hoverable>
          <thead>
            <tr>
              <th scope="col">{name}</th>
              <th className="kind-col" scope="col">
                {t(hasCondition ? 'resources_type' : 'media_settings_action')}
              </th>
              {hasCondition && (
                <th className="condition-col" scope="col">
                  {t('resources_size')}
                </th>
              )}
              <th className="control-col" scope="col">
                {t('media_settings_capture')}
              </th>
              <th className="remove-col" scope="col" aria-label={t('media_settings_remove')} />
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id}>
                <td>
                  <button
                    type="button"
                    className="rule-name"
                    title={row.title}
                    aria-label={t('media_settings_edit') + ' · ' + row.title}
                    onClick={() => edit(row.id)}
                  >
                    {row.title}
                  </button>
                  <small className="mobile-rule-meta">
                    {[row.kind, row.condition].filter(Boolean).join(' · ')}
                  </small>
                </td>
                <td className="kind-col">{row.kind}</td>
                {hasCondition && <td className="condition-col">{row.condition}</td>}
                <td className="control-col">
                  <Switch
                    label={t('media_settings_capture') + ' · ' + row.title}
                    checked={row.enabled}
                    onChange={(v) => toggle(row.id, v)}
                  />
                </td>
                <td className="remove-col">
                  <IconButton
                    size="small"
                    label={t('media_settings_remove') + ' · ' + row.title}
                    onClick={() => remove(row.id)}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </TableMarkup>
      ) : (
        <Placeholder variant={query ? 'search' : 'empty'} title={t('options_rules_empty')} />
      )}
      {pages > 1 && (
        <Pagination
          className="rule-table-footer"
          compact
          size="small"
          showJump={false}
          page={page}
          pageSize={PAGE_SIZE}
          total={results.length}
          onPageChange={setPage}
          previousLabel={t('rules_previous')}
          nextLabel={t('rules_next')}
        />
      )}
    </div>
  );
}
