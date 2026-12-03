import { useListSorting } from "../ui/useListSorting";
import { displayDate } from "../controls/date-value";
import { useEffect, useState } from "react";
import {
  moneyUnits,
  moneyText,
  type PendingMovement,
  type AllocationDetail,
} from "@erp/shared";
import { OffCanvas } from "../ui/OffCanvas";
import { DataTable } from "../ui/DataTable";
import { Pagination } from "../ui/Pagination";
import { FormToolbarActions } from "../ui/FormToolbarActions";
import { AmountBox, TextBox } from "../controls";
import { pendingList } from "../../services/cash-movement";
import { ApiRequestError } from "../../services/http";
import { amount, message } from "./format";
const noAllocations: AllocationDetail[] = [];
export function AllocationPicker({
  client,
  voucher,
  initial = noAllocations,
  advance,
  onConfirm,
  onClose,
  onExpired,
}: {
  client: string;
  voucher: string;
  initial?: AllocationDetail[];
  advance?: { id: string; available: string };
  onConfirm: (rows: AllocationDetail[]) => void | Promise<void>;
  onClose: () => void;
  onExpired: () => void;
}) {
  const [selected, setSelected] = useState<Record<string, AllocationDetail>>(
      {},
    ),
    [rows, setRows] = useState<PendingMovement[]>([]),
    [total, setTotal] = useState(0),
    [page, setPage] = useState(1),
    [q, setQ] = useState(""),
    [search, setSearch] = useState(""),
    [revision, setRevision] = useState(0),
    [saving, setSaving] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const sorting = useListSorting(setPage);
  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError("");
    void pendingList(
      {
        ...sorting.query,
        Cliente: client,
        ...(advance ? { OrigenAdelanto: advance.id } : {}),
        Comprobante: voucher,
        q: search,
        pagina: String(page),
        Excluir: initial.map((a) => a.CuentaCorriente).join(","),
      },
      request.signal,
    )
      .then((data) => {
        if (request.signal.aborted) return;
        if (page > 1 && !data.registros.length) {
          setPage(Math.max(1, Math.ceil(data.total / data.limite)));
          return;
        }
        setRows(data.registros);
        setTotal(data.total);
        setSelected((current) => {
          const next = { ...current };
          for (const row of data.registros)
            if (next[row.IDTabla])
              next[row.IDTabla] = {
                ...next[row.IDTabla]!,
                Pendiente: row.Pendiente,
              };
          return next;
        });
      })
      .catch((e) => {
        if (request.signal.aborted) return;
        if (e instanceof ApiRequestError && e.status === 401) onExpired();
        else setError(message(e));
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [
    client,
    advance?.id,
    voucher,
    initial,
    search,
    page,
    revision,
    onExpired,
    sorting.value,
  ]);
  function choose(keys: string[]) {
    setSelected((current) => {
      const next = Object.fromEntries(
        Object.entries(current).filter(([key]) => keys.includes(key)),
      );
      for (const key of keys) {
        if (next[key]) continue;
        const row = rows.find((r) => r.IDTabla === key);
        if (row)
          next[key] = {
            CuentaCorriente: key,
            Importe: row.Pendiente,
            ImporteOriginal: row.Importe,
            Pendiente: row.Pendiente,
            NumeroComprobanteTexto: row.NumeroComprobanteTexto,
            ComprobanteDescripcion: row.ComprobanteDescripcion,
            FechaOrigen: row.FechaOrigen,
          };
      }
      return next;
    });
  }
  const chosen = Object.values(selected);
  const applied = chosen.reduce((sum, a) => {
    try {
      return sum + moneyUnits(a.Importe);
    } catch {
      return sum;
    }
  }, 0n);
  async function confirm() {
    if (saving) return;
    setError("");
    try {
      if (initial.length + Object.keys(selected).length > 100)
        throw new Error("Se permiten hasta 100 afectaciones por movimiento.");
      for (const a of chosen)
        if (
          moneyUnits(a.Importe) <= 0n ||
          moneyUnits(a.Importe) > moneyUnits(a.Pendiente)
        )
          throw new Error(
            "El importe a afectar debe ser mayor que cero y no superar el pendiente.",
          );
      if (advance && (applied <= 0n || applied > moneyUnits(advance.available)))
        throw new Error("Seleccioná un importe dentro del adelanto disponible.");
      setSaving(true);
      await onConfirm(chosen);
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 401) onExpired();
      else setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <OffCanvas
      open
      size="lg"
      title="Pendientes de Cuenta corriente"
      onClose={onClose}
      busy={saving}
      footer={
        <FormToolbarActions
          closeAction={
            <button className="button secondary" disabled={saving} onClick={onClose}>
              Cancelar
            </button>
          }
        >
          <button
            className="button primary"
            disabled={loading || saving || Boolean(advance && !chosen.length)}
            onClick={() => void confirm()}
          >
            Confirmar afectaciones
          </button>
        </FormToolbarActions>
      }
    >
      {advance && (
        <p className="muted small">
          Adelanto disponible: {amount(advance.available)} · A aplicar: {amount(moneyText(applied))}
        </p>
      )}
      <form
        className="cash-search"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setSearch(q);
          setRevision((n) => n + 1);
        }}
      >
        <TextBox label="Búsqueda" value={q} onValueChange={setQ} disabled={saving} />
        <button className="button secondary" disabled={saving}>Buscar</button>
      </form>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <DataTable
        sort={sorting.value}
        onSortChange={sorting.onChange}
        caption="Movimientos pendientes"
        rows={rows}
        rowKey={(r) => r.IDTabla}
        rowLabel={(r) => r.NumeroComprobanteTexto}
        loading={loading}
        selectionDisabled={saving}
        selectionMode="multiple"
        selectedKeys={Object.keys(selected)}
        onMultipleSelectionChange={choose}
        columns={[
          {
            key: "numero",
            sort: "Comprobante",
            label: "Comprobante",
            render: (r) => (
              <>
                {r.ComprobanteDescripcion} · {r.NumeroComprobanteTexto}
              </>
            ),
          },
          {
            key: "fecha",
            sort: "FechaOrigen",
            label: "Fecha",
            render: (r) => displayDate(r.FechaOrigen),
          },
          {
            key: "original",
            sort: "Importe",
            label: "Original",
            render: (r) => amount(r.Importe),
          },
          {
            key: "pendiente",
            sort: "Pendiente",
            label: "Pendiente",
            render: (r) => amount(r.Pendiente),
          },
          {
            key: "aplicar",
            label: "A afectar",
            property: (r) =>
              selected[r.IDTabla]
                ? amount(selected[r.IDTabla]!.Importe)
                : "Sin seleccionar",
            render: (r) =>
              selected[r.IDTabla] ? (
                <AmountBox
                  label={
                    <span className="sr-only">{`Afectar ${r.NumeroComprobanteTexto}`}</span>
                  }
                  value={selected[r.IDTabla]!.Importe}
                  disabled={saving}
                  onValueChange={(value) =>
                    setSelected((s) => ({
                      ...s,
                      [r.IDTabla]: { ...s[r.IDTabla]!, Importe: value },
                    }))
                  }
                />
              ) : null,
          },
        ]}
      />
      <Pagination
        page={page}
        total={total}
        limit={20}
        loading={loading || saving}
        onChange={setPage}
      />
      <p className="cash-total">
        Seleccionados: {Object.keys(selected).length} · Total:{" "}
        {amount(moneyText(applied))}
      </p>
    </OffCanvas>
  );
}
