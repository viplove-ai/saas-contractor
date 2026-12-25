import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { useState, type ReactNode } from 'react';
import { apiErrorDetail } from '../../shared/apiClient';
import { formatAmount, formatQuantity } from '../../shared/formatters';
import { StatusChip, type RecordStatus } from '../../shared/StatusChip';
import { AddExpensePage, chipStatus } from '../expenses/AddExpensePage';
import { useDayExpenses, useSubmitExpense } from '../expenses/api';
import { useDayReceipts } from '../inventory/api';
import { ReceiveMaterialPage } from '../inventory/ReceiveMaterialPage';

interface StepProps {
  siteId: string;
  date: string;
  /** Holds the permission the record needs, on a report still being written. */
  canAdd: boolean;
}

/**
 * The daily report's first step: what arrived at the site that day.
 *
 * <p>The list is the store's own record of the day, read by site and date — so a delivery
 * booked from the Inventory tab shows here, and one booked here shows there, because they are
 * the same row. Adding one opens the full delivery form, challan and two photographs included:
 * a quick line on the report is how deliveries used to get typed from memory in the
 * evening.</p>
 *
 * <p>It opens on a question, because an empty list says the same thing whether the gate was
 * quiet or nobody looked. A delivery on file answers it: with one there, "nothing came" is not
 * offered.</p>
 */
export function MaterialReceivedStep({
  siteId,
  date,
  canAdd,
  noMaterial,
  canAnswer,
  onAnswer,
}: StepProps & {
  /** True: nothing came. False: something did. Undefined: not answered yet. */
  noMaterial: boolean | undefined;
  canAnswer: boolean;
  onAnswer: (noMaterial: boolean) => void;
}) {
  const receipts = useDayReceipts(siteId, date);
  const [adding, setAdding] = useState(false);
  const onFile = (receipts.data?.content ?? []).some((receipt) => receipt.workflowStatus !== 'CANCELLED');
  const answer = onFile ? false : noMaterial;

  return (
    <Stack spacing={1.5}>
      <ToggleButtonGroup
        exclusive
        aria-label="Was material received today?"
        value={answer === undefined ? null : answer ? 'none' : 'received'}
        onChange={(_event, next: 'none' | 'received' | null) => next && onAnswer(next === 'none')}
        disabled={!canAnswer}
        sx={{ flexDirection: { xs: 'column', sm: 'row' }, alignItems: 'stretch' }}
      >
        <ToggleButton value="none" disabled={!canAnswer || onFile} sx={{ minHeight: 48, px: 2 }}>
          No material received today
        </ToggleButton>
        <ToggleButton value="received" sx={{ minHeight: 48, px: 2 }}>
          Yes, material received
        </ToggleButton>
      </ToggleButtonGroup>
      {receipts.isLoading && <CircularProgress size={24} />}
      {receipts.isError && <Alert severity="error">{apiErrorDetail(receipts.error)}</Alert>}
      {receipts.data && !onFile && answer === false && (
        <Typography color="text.secondary">No material added yet.</Typography>
      )}
      {(receipts.data?.content ?? []).map((receipt) => (
        <RecordCard
          key={receipt.id}
          number={receipt.grnNumber}
          status={receipt.workflowStatus as RecordStatus}
          lines={[
            ...(receipt.challanNumber ? [`Challan ${receipt.challanNumber}`] : []),
            ...receipt.lines.map(
              (line) => `${line.materialName ?? 'Material'} — ${formatQuantity(line.quantity, line.unitCode)}`,
            ),
          ]}
        />
      ))}
      {/* A reader who cannot change the answer may still book a late lorry. */}
      {canAdd && (answer === false || !canAnswer) && (
        <Box>
          <Button startIcon={<AddIcon />} variant="outlined" onClick={() => setAdding(true)} sx={{ minHeight: 48 }}>
            Add material
          </Button>
        </Box>
      )}
      <FormDialog title="Add material" open={adding} onClose={() => setAdding(false)}>
        <ReceiveMaterialPage embed={{ siteId, date, onDone: () => setAdding(false) }} />
      </FormDialog>
    </Stack>
  );
}

/**
 * The daily report's second step: what was spent at the site that day.
 *
 * <p>The same rule as the deliveries — the bill book's own rows for the day, and the full
 * expense form to add one. A bill added here is saved as a draft, exactly as on the Expenses
 * tab, and its card offers to send it for approval.</p>
 */
export function ExpensesStep({ siteId, date, canAdd }: StepProps) {
  const expenses = useDayExpenses(siteId, date);
  const submit = useSubmitExpense();
  const [adding, setAdding] = useState(false);

  return (
    <Stack spacing={1.5}>
      {expenses.isLoading && <CircularProgress size={24} />}
      {expenses.isError && <Alert severity="error">{apiErrorDetail(expenses.error)}</Alert>}
      {submit.isError && <Alert severity="error">{apiErrorDetail(submit.error)}</Alert>}
      {expenses.data?.content.length === 0 && (
        <Typography color="text.secondary">No expenses today yet.</Typography>
      )}
      {(expenses.data?.content ?? []).map((expense) => (
        <RecordCard
          key={expense.id}
          number={expense.expenseNumber}
          status={chipStatus(expense.workflowStatus)}
          amount={formatAmount(expense.totalAmount)}
          lines={[
            [expense.categoryName, expense.description].filter(Boolean).join(' · '),
          ]}
          action={
            canAdd && expense.workflowStatus === 'DRAFT' ? (
              <Button
                size="small"
                variant="outlined"
                disabled={submit.isPending}
                onClick={() => submit.mutate(expense.id)}
              >
                Send for approval
              </Button>
            ) : undefined
          }
        />
      ))}
      {canAdd && (
        <Box>
          <Button startIcon={<AddIcon />} variant="outlined" onClick={() => setAdding(true)} sx={{ minHeight: 48 }}>
            Add expense
          </Button>
        </Box>
      )}
      <FormDialog title="Add expense" open={adding} onClose={() => setAdding(false)}>
        <AddExpensePage embed={{ siteId, date, onDone: () => setAdding(false) }} />
      </FormDialog>
    </Stack>
  );
}

function RecordCard({
  number,
  status,
  amount,
  lines,
  action,
}: {
  number: string;
  status: RecordStatus;
  amount?: string;
  lines: string[];
  action?: ReactNode;
}) {
  return (
    <Paper elevation={0} sx={{ p: 1.5, border: 1, borderColor: 'divider' }}>
      <Stack spacing={0.5}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography fontWeight={600}>{number}</Typography>
          <StatusChip status={status} />
          <Box sx={{ flexGrow: 1 }} />
          {amount && <Typography fontWeight={600}>{amount}</Typography>}
        </Stack>
        {lines.map((line) => (
          <Typography key={line} variant="body2" color="text.secondary">
            {line}
          </Typography>
        ))}
        {action && <Box sx={{ pt: 0.5 }}>{action}</Box>}
      </Stack>
    </Paper>
  );
}

/** The full record form over the report: the whole screen on a phone, a dialog elsewhere. */
function FormDialog({
  title,
  open,
  onClose,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  return (
    <Dialog open={open} onClose={onClose} fullScreen={phone} fullWidth maxWidth="md">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center' }}>
        <Box sx={{ flexGrow: 1 }}>{title}</Box>
        <IconButton aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent>{children}</DialogContent>
    </Dialog>
  );
}
