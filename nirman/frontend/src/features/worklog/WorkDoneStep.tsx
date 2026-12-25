import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { figure, inkEdge, marginNote } from '../../app/sketch';
import { tokens } from '../../app/theme';
import { formatQuantity } from '../../shared/formatters';
import { idleMen } from './shares';
import type { PickItem, WorkDay, WorkLog } from './types';
import { ItemPicker, pickItemFrom, WorkItemEditor } from './WorkItemEditor';

/** An item the records say was touched today — material issued, labour charged — with no log yet. */
export interface ChargedItem {
  boqItemId: string;
  itemNumber: string;
  because: string;
}

/** A work line already on the report that was not recorded item by item (an older report). */
export interface OtherLine {
  key: string;
  label: string;
  quantity: string;
}

/**
 * The engineer's half of the same list: his measured figure beside what the site reported.
 *
 * <p>Absent for the supervisor. The value is what his signature will claim; it starts as the
 * site's reported quantity and is his to correct.</p>
 */
export interface Measuring {
  valueFor: (log: WorkLog) => string;
  onChange: (log: WorkLog, value: string) => void;
  others: OtherLine[];
  onOtherChange: (key: string, value: string) => void;
  onOtherRemove: (key: string) => void;
}

type Mode = { kind: 'list' } | { kind: 'pick' } | { kind: 'edit'; item: PickItem | undefined; log: WorkLog | undefined };

/**
 * The first step of the daily report: what was worked on, item by item (docs/11).
 *
 * <p>Pick an item, say how much was done, where, and which of the men on the roll did it; then
 * the next item. Each item saves on its own the moment it is done — into the day's work log,
 * not the report — so it can be filled in through the day and nothing typed at the column is
 * lost to a report nobody saved. The engineer sees the same list with a measured box against
 * each item; that box, not the site's figure, is what his signature claims.</p>
 */
export function WorkDoneStep({
  siteId,
  siteLabel,
  date,
  day,
  loading,
  items,
  itemsLoading,
  itemsError,
  charged,
  readOnly,
  measuring,
}: {
  siteId: string;
  siteLabel: string;
  date: string;
  day: WorkDay | undefined;
  loading: boolean;
  items: PickItem[] | undefined;
  itemsLoading: boolean;
  itemsError: string | undefined;
  charged: ChargedItem[];
  readOnly: boolean;
  measuring: Measuring | undefined;
}) {
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [message, setMessage] = useState<string | undefined>();

  if (loading || !day) {
    return <CircularProgress />;
  }

  const logs = day.logs;
  const closed = readOnly || day.signed;

  function itemFor(boqItemId: string): PickItem | undefined {
    return items?.find((candidate) => candidate.boqItemId === boqItemId);
  }

  function open(boqItemId: string) {
    setMessage(undefined);
    const log = logs.find((candidate) => candidate.boqItemId === boqItemId);
    const item = itemFor(boqItemId) ?? (log ? pickItemFrom(log) : undefined);
    if (item) setMode({ kind: 'edit', item, log });
  }

  /** Ad hoc work: a new one, or the recorded one to correct. */
  function openAdhoc(log?: WorkLog) {
    setMessage(undefined);
    setMode({ kind: 'edit', item: undefined, log });
  }

  if (mode.kind === 'pick') {
    return (
      <Stack spacing={1.5}>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline">
          <Typography variant="h2" sx={{ fontSize: '1.15rem' }}>
            Which item was worked on?
          </Typography>
          <Button onClick={() => setMode({ kind: 'list' })}>Back to the list</Button>
        </Stack>
        <Button
          variant="outlined"
          startIcon={<AddIcon />}
          onClick={() => openAdhoc()}
          sx={{ alignSelf: 'flex-start', minHeight: 48 }}
        >
          Not in the list: ad hoc work
        </Button>
        <ItemPicker
          items={items}
          loading={itemsLoading}
          error={itemsError}
          logged={logs}
          onPick={(item) => open(item.boqItemId)}
        />
      </Stack>
    );
  }

  if (mode.kind === 'edit') {
    return (
      <WorkItemEditor
        // A fresh editor per item, so one item's half-typed figures never carry into the next.
        key={mode.log?.id ?? mode.item?.boqItemId ?? 'adhoc'}
        siteId={siteId}
        siteLabel={siteLabel}
        date={date}
        day={day}
        item={mode.item}
        editing={mode.log}
        readOnly={closed}
        onCancel={() => setMode({ kind: 'list' })}
        onDone={(done) => {
          setMessage(done);
          setMode({ kind: 'list' });
        }}
      />
    );
  }

  const idle = day.usesOutsourcedLabour ? [] : idleMen(day.roll);
  const loggedIds = new Set(logs.map((log) => log.boqItemId));
  const unlogged = charged.filter((item) => !loggedIds.has(item.boqItemId));

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h2" sx={{ fontSize: '1.15rem' }}>
          Work done today
        </Typography>
        <Typography sx={{ ...marginNote, mt: 0.5 }}>
          {measuring
            ? 'What the site recorded, item by item. Your measured figure is what the signature claims — it starts as the site’s and is yours to correct.'
            : 'Item by item: what was worked on, how much, and who did it. Each item saves as soon as you finish it. The engineer checks the quantities before they count.'}
        </Typography>
      </Box>

      {message && (
        <Alert severity="success" onClose={() => setMessage(undefined)}>
          {message}
        </Alert>
      )}
      {day.signed && (
        <Alert severity="info">The report for this day is signed, so its work is claimed and closed.</Alert>
      )}

      {logs.length === 0 && (
        <Typography color="text.secondary">Nothing recorded for this day yet.</Typography>
      )}

      {logs.map((log, index) => (
        <LoggedItemCard
          key={log.id}
          seed={index}
          log={log}
          onOpen={() => (log.boqItemId ? open(log.boqItemId) : openAdhoc(log))}
          measured={measuring ? measuring.valueFor(log) : undefined}
          onMeasured={measuring && !day.signed ? (value) => measuring.onChange(log, value) : undefined}
        />
      ))}

      {measuring && measuring.others.length > 0 && (
        <Box>
          <Typography variant="overline" sx={{ color: 'text.secondary', display: 'block' }}>
            ALSO ON THIS REPORT
          </Typography>
          <Stack spacing={1}>
            {measuring.others.map((line) => (
              <Stack key={line.key} direction="row" spacing={1} alignItems="center">
                <Typography sx={{ flexGrow: 1, minWidth: 0 }} noWrap>
                  {line.label}
                </Typography>
                <TextField
                  size="small"
                  type="number"
                  label="Measured"
                  value={line.quantity}
                  disabled={day.signed}
                  onChange={(event) => measuring.onOtherChange(line.key, event.target.value)}
                  sx={{ width: 120 }}
                />
                <IconButton
                  aria-label={`Remove ${line.label}`}
                  disabled={day.signed}
                  onClick={() => measuring.onOtherRemove(line.key)}
                >
                  <DeleteOutlineIcon />
                </IconButton>
              </Stack>
            ))}
          </Stack>
        </Box>
      )}

      {idle.length > 0 && logs.length > 0 && (
        <Alert severity="warning">
          {idle.length} {idle.length === 1 ? 'man' : 'men'} on the roll {idle.length === 1 ? 'is' : 'are'} on no
          item yet: {idle.slice(0, 4).map((man) => man.workerName).join(', ')}
          {idle.length > 4 ? ` and ${idle.length - 4} more` : ''}.
        </Alert>
      )}

      {!closed && unlogged.length > 0 && (
        <Box>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.75 }}>
            The records say these were worked on too:
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {unlogged.map((item) => (
              <Chip
                key={item.boqItemId}
                icon={<AddIcon />}
                variant="outlined"
                label={`${item.itemNumber} · ${item.because}`}
                onClick={() => open(item.boqItemId)}
              />
            ))}
          </Stack>
        </Box>
      )}

      {!closed && (
        <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap>
          <Button
            variant="contained"
            color="secondary"
            startIcon={<AddIcon />}
            onClick={() => {
              setMessage(undefined);
              setMode({ kind: 'pick' });
            }}
            sx={{ minHeight: 48 }}
          >
            {logs.length === 0 ? 'Choose item from list' : 'Choose another item'}
          </Button>
          <Button
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={() => openAdhoc()}
            sx={{ minHeight: 48 }}
          >
            Ad hoc work
          </Button>
        </Stack>
      )}
    </Stack>
  );
}

function LoggedItemCard({
  seed,
  log,
  onOpen,
  measured,
  onMeasured,
}: {
  seed: number;
  log: WorkLog;
  onOpen: () => void;
  measured: string | undefined;
  onMeasured: ((value: string) => void) | undefined;
}) {
  const unit = log.unitCode ?? undefined;
  const reported = log.reportedQuantity == null ? 'no quantity' : formatQuantity(log.reportedQuantity, unit);
  const differs =
    measured !== undefined && measured !== '' && log.reportedQuantity != null && Number(measured) !== log.reportedQuantity;
  return (
    <Paper variant="outlined" sx={{ ...inkEdge(seed % 4), p: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="baseline">
        <Typography sx={{ ...figure, fontWeight: 600, minWidth: 52 }}>{log.itemNumber ?? 'Ad hoc'}</Typography>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography noWrap>{log.description}</Typography>
          <Typography variant="body2" color="text.secondary">
            {measured === undefined ? reported : `Site reported ${reported}`} · {log.menOnItem}{' '}
            {log.menOnItem === 1 ? 'man' : 'men'}
            {log.workLocation ? ` · ${log.workLocation}` : ''}
          </Typography>
        </Box>
        <Button size="small" onClick={onOpen}>
          Open
        </Button>
      </Stack>
      {measured !== undefined && (
        <TextField
          size="small"
          type="number"
          label="Measured"
          value={measured}
          disabled={!onMeasured}
          onChange={(event) => onMeasured?.(event.target.value)}
          helperText={differs ? 'Differs from what the site reported' : ' '}
          slotProps={{
            htmlInput: { min: 0, step: 'any', inputMode: 'decimal' },
            input: unit ? { endAdornment: <InputAdornment position="end">{unit}</InputAdornment> } : {},
            formHelperText: { sx: { color: differs ? tokens.annotation : undefined } },
          }}
          sx={{ mt: 1.5, maxWidth: 220 }}
        />
      )}
    </Paper>
  );
}
