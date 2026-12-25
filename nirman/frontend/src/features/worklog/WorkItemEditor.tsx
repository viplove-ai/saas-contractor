import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import SearchIcon from '@mui/icons-material/Search';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { figure, inkEdge, marginNote } from '../../app/sketch';
import { tokens } from '../../app/theme';
import { apiErrorDetail } from '../../shared/apiClient';
import { formatQuantity } from '../../shared/formatters';
import { useDeleteWorkLog, useSaveWorkLog, useSkillCategories, useUnits } from './api';
import { defaultShare, remainingFor, shareLabel, stepsWithin } from './shares';
import type { PickItem, RollMan, WorkDay, WorkLog } from './types';

interface TradeDraft {
  key: string;
  skillCategoryId: string;
  headCount: string;
}

/**
 * One contract item's work for the day: how much was done, where, and who did it.
 *
 * <p>Opened from the daily report's Work done step (docs/11). The quantity is a <em>report</em>:
 * the engineer confirms or corrects it on the same list before he signs, and only his signature
 * claims. Nothing here marks attendance — the men offered are the ones already on the morning
 * roll, and this only divides their day between the items they worked on.</p>
 *
 * <p>Without an item it records ad hoc work: he says what it was and what it is counted in.
 * The words are fixed once saved, as an item is — they are what the report knows it by.</p>
 */
export function WorkItemEditor({
  siteId,
  siteLabel,
  date,
  day,
  item,
  editing,
  readOnly,
  onDone,
  onCancel,
}: {
  siteId: string;
  siteLabel: string;
  date: string;
  day: WorkDay;
  /** Absent for ad hoc work. */
  item: PickItem | undefined;
  editing: WorkLog | undefined;
  readOnly: boolean;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [logId] = useState(() => editing?.id ?? crypto.randomUUID());
  const [quantity, setQuantity] = useState(
    editing?.reportedQuantity == null ? '' : String(editing.reportedQuantity),
  );
  const [location, setLocation] = useState(editing?.workLocation ?? '');
  const [men, setMen] = useState<Map<string, number>>(
    () => new Map((editing?.labour ?? []).map((line) => [line.workerId, line.dayShare])),
  );
  const [trades, setTrades] = useState<TradeDraft[]>(() =>
    (editing?.trades ?? []).map((line) => ({
      key: crypto.randomUUID(),
      skillCategoryId: line.skillCategoryId,
      headCount: String(line.headCount),
    })),
  );

  const [description, setDescription] = useState(item ? '' : (editing?.description ?? ''));
  const [unitId, setUnitId] = useState(item ? '' : (editing?.unitId ?? ''));
  const units = useUnits(!item);
  const name = item?.itemNumber ?? (description.trim() || 'Ad hoc work');

  const save = useSaveWorkLog(`${name}, ${siteLabel}`);
  const remove = useDeleteWorkLog(siteId, date);
  const outsourced = day.usesOutsourcedLabour;
  const skills = useSkillCategories(outsourced);

  const quantityInvalid = quantity.trim() !== '' && !(Number(quantity) >= 0);
  const duplicateTrade =
    new Set(trades.map((line) => line.skillCategoryId).filter(Boolean)).size !==
    trades.filter((line) => line.skillCategoryId).length;

  async function submit() {
    const result = await save.mutateAsync({
      id: logId,
      siteId,
      date,
      boqItemId: item?.boqItemId ?? null,
      adhocDescription: item ? null : description.trim(),
      adhocUnitId: item ? null : unitId || null,
      reportedQuantity: quantity.trim() === '' ? null : Number(quantity),
      workLocation: location.trim() || null,
      remarks: editing?.remarks ?? null,
      labour: outsourced ? [] : [...men.entries()].map(([workerId, dayShare]) => ({ workerId, dayShare })),
      trades: outsourced
        ? trades
            .filter((line) => line.skillCategoryId && Number(line.headCount) > 0)
            .map((line) => ({ skillCategoryId: line.skillCategoryId, headCount: Number(line.headCount) }))
        : [],
      version: editing?.version ?? null,
    });
    onDone(
      result.outcome === 'QUEUED'
        ? `${name} is saved on this phone and will go when there is signal.`
        : `${name} recorded.`,
    );
  }

  async function deleteLog() {
    if (!editing) return;
    await remove.mutateAsync(editing.id);
    onDone(`${name} removed from the day.`);
  }

  return (
    <Stack spacing={2}>
      {item ? (
        <ChosenItem item={item} onChange={editing ? undefined : onCancel} />
      ) : (
        <Paper variant="outlined" sx={{ ...inkEdge(0, { emphasis: true }), p: 2.5 }}>
          <Typography variant="overline" sx={{ color: tokens.annotation }}>
            AD HOC WORK
          </Typography>
          <TextField
            label="What was the work"
            placeholder="Site clearance behind Block B"
            value={description}
            disabled={readOnly || editing !== undefined}
            onChange={(event) => setDescription(event.target.value.slice(0, 500))}
            helperText={
              editing
                ? 'To change the words, remove this and add it again'
                : 'For work that is not in the item list. It is reported, not claimed.'
            }
            fullWidth
            multiline
            sx={{ mt: 1 }}
          />
        </Paper>
      )}

      <Paper variant="outlined" sx={{ ...inkEdge(1), p: 2.5 }}>
        <Typography variant="overline" sx={{ color: tokens.annotation }}>
          WHAT WAS DONE
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1 }}>
          <TextField
            label="Quantity today"
            type="number"
            value={quantity}
            disabled={readOnly}
            onChange={(event) => setQuantity(event.target.value)}
            error={quantityInvalid}
            helperText="Leave blank for shuttering, curing — work with nothing to measure yet"
            slotProps={{
              htmlInput: { min: 0, step: 'any', inputMode: 'decimal' },
              input: item?.unitCode
                ? { endAdornment: <InputAdornment position="end">{item.unitCode}</InputAdornment> }
                : {},
            }}
            sx={{ flex: 1 }}
          />
          {!item && (
            <TextField
              select
              label="Unit"
              value={units.data?.some((unit) => unit.id === unitId) ? unitId : ''}
              disabled={readOnly}
              onChange={(event) => setUnitId(event.target.value)}
              sx={{ flex: 1 }}
            >
              <MenuItem value="">No unit</MenuItem>
              {(units.data ?? []).map((unit) => (
                <MenuItem key={unit.id} value={unit.id}>
                  {unit.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField
            label="Where"
            placeholder="Block B, first floor"
            value={location}
            disabled={readOnly}
            onChange={(event) => setLocation(event.target.value.slice(0, 150))}
            sx={{ flex: 1 }}
          />
        </Stack>
      </Paper>

      {outsourced ? (
        <TradesCard trades={trades} skills={skills.data ?? []} duplicate={duplicateTrade} onChange={setTrades} />
      ) : (
        <MenCard roll={day.roll} editing={editing} men={men} onChange={setMen} />
      )}

      {item && (
        <Typography sx={marginNote}>
          Cement, steel or anything else from the store for this item?{' '}
          <Box component={Link} to={`/inventory/issue?item=${item.boqItemId}`} sx={{ color: 'inherit' }}>
            Issue it against {item.itemNumber}
          </Box>
          .
        </Typography>
      )}

      {save.isError && <Alert severity="error">{apiErrorDetail(save.error)}</Alert>}
      {remove.isError && <Alert severity="error">{apiErrorDetail(remove.error)}</Alert>}

      <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
        <Button
          variant="contained"
          color="secondary"
          disabled={readOnly || save.isPending || quantityInvalid || duplicateTrade || (!item && !description.trim())}
          onClick={() => void submit()}
          startIcon={<CheckIcon />}
          sx={{ minHeight: 48 }}
        >
          {/* Done saves: the report has no Save button anywhere, and this is no exception. */}
          Done
        </Button>
        <Button onClick={onCancel} sx={{ minHeight: 48 }}>
          Discard
        </Button>
        {save.isPending && <CircularProgress size={22} />}
        <Box sx={{ flexGrow: 1 }} />
        {editing && !readOnly && (
          <Button color="error" onClick={() => void deleteLog()} disabled={remove.isPending}>
            Remove item
          </Button>
        )}
      </Stack>
    </Stack>
  );
}

/** The item a log was made against, or nothing for ad hoc work. */
export function pickItemFrom(log: WorkLog): PickItem | undefined {
  if (!log.boqItemId) return undefined;
  return {
    boqItemId: log.boqItemId,
    itemNumber: log.itemNumber ?? '',
    description: log.description,
    category: null,
    unitId: log.unitId,
    unitCode: log.unitCode,
    contractQuantity: null,
    completedQuantity: null,
    lastWorkedOn: null,
  };
}

/** Step 1. Recently worked items first, then the rest; search on number or any word. */
export function ItemPicker({
  items,
  loading,
  error,
  logged,
  onPick,
}: {
  items: PickItem[] | undefined;
  loading: boolean;
  error: string | undefined;
  logged: WorkLog[];
  onPick: (item: PickItem) => void;
}) {
  const [search, setSearch] = useState('');
  const loggedIds = useMemo(() => new Set(logged.map((log) => log.boqItemId)), [logged]);

  const filtered = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (items ?? []).filter((item) => {
      const haystack = `${item.itemNumber} ${item.description}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  }, [items, search]);
  const recent = filtered.filter((item) => item.lastWorkedOn);
  const rest = filtered.filter((item) => !item.lastWorkedOn);

  return (
    <Stack spacing={1.5}>
      <TextField
        autoFocus
        placeholder="Item number or any word — e.g. 4.1, PCC, plaster"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        slotProps={{
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon />
              </InputAdornment>
            ),
          },
        }}
      />
      {loading && <CircularProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {items && items.length === 0 && (
        <Alert severity="info">This site has no contract items yet. The BOQ is added from the project screen.</Alert>
      )}
      {items && items.length > 0 && filtered.length === 0 && (
        <Typography sx={marginNote}>No item matches &ldquo;{search}&rdquo;.</Typography>
      )}
      {recent.length > 0 && <ItemGroup label="WORKED HERE LATELY" items={recent} logged={loggedIds} onPick={onPick} />}
      {rest.length > 0 && (
        <ItemGroup label={recent.length > 0 ? 'EVERYTHING ELSE' : 'CONTRACT ITEMS'} items={rest} logged={loggedIds} onPick={onPick} />
      )}
    </Stack>
  );
}

function ItemGroup({
  label,
  items,
  logged,
  onPick,
}: {
  label: string;
  items: PickItem[];
  logged: Set<string | null>;
  onPick: (item: PickItem) => void;
}) {
  return (
    <Box>
      <Typography variant="overline" sx={{ color: 'text.secondary', display: 'block', mb: 0.75 }}>
        {label}
      </Typography>
      <Stack spacing={1}>
        {items.map((item, index) => (
          <Box
            key={item.boqItemId}
            component="button"
            type="button"
            onClick={() => onPick(item)}
            sx={{
              ...inkEdge(index % 4),
              boxShadow: 'none',
              border: '1.5px solid rgba(20,24,29,0.45)',
              bgcolor: 'background.paper',
              textAlign: 'left',
              font: 'inherit',
              color: 'inherit',
              cursor: 'pointer',
              p: 1.5,
              minHeight: 56,
              display: 'flex',
              gap: 1.5,
              alignItems: 'baseline',
            }}
          >
            <Typography sx={{ ...figure, fontWeight: 600, minWidth: 56 }}>{item.itemNumber}</Typography>
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography noWrap>{item.description}</Typography>
              <Typography variant="body2" color="text.secondary">
                {progressText(item)}
                {logged.has(item.boqItemId) && ' · recorded today — tap to correct'}
              </Typography>
            </Box>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

function progressText(item: PickItem): string {
  const unit = item.unitCode ?? '';
  if (item.contractQuantity == null) return unit;
  return `${formatQuantity(item.completedQuantity ?? 0)} / ${formatQuantity(item.contractQuantity, unit)} done`;
}

function ChosenItem({ item, onChange }: { item: PickItem; onChange: (() => void) | undefined }) {
  return (
    <Paper variant="outlined" sx={{ ...inkEdge(0, { emphasis: true }), p: 2 }}>
      <Stack direction="row" spacing={1.5} alignItems="baseline">
        <Typography sx={{ ...figure, fontWeight: 600, fontSize: '1.1rem' }}>{item.itemNumber}</Typography>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography sx={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {item.description}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {progressText(item)}
          </Typography>
        </Box>
        {onChange && (
          <Button size="small" onClick={onChange}>
            Change
          </Button>
        )}
      </Stack>
    </Paper>
  );
}

/** Step 3, own labour: the men on today's roll, each with what is left of his day. */
function MenCard({
  roll,
  editing,
  men,
  onChange,
}: {
  roll: RollMan[];
  editing: WorkLog | undefined;
  men: Map<string, number>;
  onChange: (men: Map<string, number>) => void;
}) {
  function toggle(man: RollMan, remaining: number) {
    const next = new Map(men);
    if (next.has(man.workerId)) {
      next.delete(man.workerId);
    } else {
      next.set(man.workerId, defaultShare(remaining));
    }
    onChange(next);
  }

  function setShare(workerId: string, share: number) {
    const next = new Map(men);
    next.set(workerId, share);
    onChange(next);
  }

  const total = [...men.values()].reduce((sum, share) => sum + share, 0);

  return (
    <Paper variant="outlined" sx={{ ...inkEdge(2), p: 2.5 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="baseline">
        <Typography variant="overline" sx={{ color: tokens.annotation }}>
          WHO DID IT
        </Typography>
        {men.size > 0 && (
          <Typography sx={{ ...figure, fontSize: '0.875rem', color: 'text.secondary' }}>
            {men.size} men · {formatQuantity(total)} man-days
          </Typography>
        )}
      </Stack>
      {roll.length === 0 ? (
        <Box sx={{ mt: 1 }}>
          <Typography color="text.secondary">
            Nobody is marked present on this day yet. The men come off the morning muster.
          </Typography>
          <Button component={Link} to="/attendance/mark" variant="outlined" sx={{ mt: 1.5 }}>
            Mark attendance
          </Button>
        </Box>
      ) : (
        <Stack spacing={0.75} sx={{ mt: 1 }}>
          {roll.map((man) => {
            const remaining = remainingFor(man, editing);
            const chosen = men.get(man.workerId);
            const full = chosen === undefined && remaining <= 0;
            return (
              <Box key={man.workerId}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <Checkbox
                    checked={chosen !== undefined}
                    disabled={full}
                    onChange={() => toggle(man, remaining)}
                    slotProps={{ input: { 'aria-label': man.workerName } }}
                  />
                  <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                    <Typography noWrap sx={{ fontWeight: chosen !== undefined ? 600 : 400 }}>
                      {man.workerName}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {man.workerCode} · {man.dayUnits < 1 ? 'half day' : 'present'}
                      {full ? ' · day already on other items' : remaining < man.dayUnits ? ` · ${shareLabel(remaining)} left` : ''}
                    </Typography>
                  </Box>
                </Stack>
                {chosen !== undefined && (
                  <ToggleButtonGroup
                    exclusive
                    size="small"
                    value={chosen}
                    onChange={(_event, value: number | null) => value != null && setShare(man.workerId, value)}
                    sx={{ ml: 6, mb: 0.5 }}
                  >
                    {stepsWithin(remaining).map((step) => (
                      <ToggleButton key={step} value={step} sx={{ minWidth: 48 }}>
                        {shareLabel(step)}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                )}
              </Box>
            );
          })}
        </Stack>
      )}
      <Typography sx={{ ...marginNote, mt: 1.5 }}>
        This divides each man&rsquo;s day between items. It is not the muster — attendance and wages stay on the
        morning roll.
      </Typography>
    </Paper>
  );
}

/** Step 3, outsourced site: men per trade on the item, with no names behind them. */
function TradesCard({
  trades,
  skills,
  duplicate,
  onChange,
}: {
  trades: TradeDraft[];
  skills: { id: string; name: string }[];
  duplicate: boolean;
  onChange: (trades: TradeDraft[]) => void;
}) {
  function patch(key: string, changes: Partial<TradeDraft>) {
    onChange(trades.map((line) => (line.key === key ? { ...line, ...changes } : line)));
  }
  return (
    <Paper variant="outlined" sx={{ ...inkEdge(2), p: 2.5 }}>
      <Typography variant="overline" sx={{ color: tokens.annotation }}>
        WHO DID IT · HOW MANY OF EACH TYPE
      </Typography>
      <Stack spacing={1.25} sx={{ mt: 1 }}>
        {trades.map((line) => (
          <Stack key={line.key} direction="row" spacing={1} alignItems="center">
            <TextField
              select
              size="small"
              label="Type of worker"
              value={line.skillCategoryId}
              onChange={(event) => patch(line.key, { skillCategoryId: event.target.value })}
              sx={{ flex: 2 }}
            >
              {skills.map((skill) => (
                <MenuItem key={skill.id} value={skill.id}>
                  {skill.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              label="Men"
              type="number"
              value={line.headCount}
              onChange={(event) => patch(line.key, { headCount: event.target.value })}
              slotProps={{ htmlInput: { min: 1, step: 1, inputMode: 'numeric' } }}
              sx={{ flex: 1 }}
            />
            <IconButton aria-label="Remove type of worker" onClick={() => onChange(trades.filter((other) => other.key !== line.key))}>
              <DeleteOutlineIcon />
            </IconButton>
          </Stack>
        ))}
        {duplicate && <Alert severity="warning">This type is already added. Put all the men in one line.</Alert>}
        <Button
          startIcon={<AddIcon />}
          onClick={() => onChange([...trades, { key: crypto.randomUUID(), skillCategoryId: '', headCount: '' }])}
          sx={{ alignSelf: 'flex-start' }}
        >
          Add another type
        </Button>
      </Stack>
    </Paper>
  );
}
