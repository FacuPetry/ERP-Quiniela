import { displayDate } from "../controls/date-value";
import { useEffect, useId, useRef, useState } from "react";
import {
  moneyUnits,
  cashStateLabel,
  cashCorrection,
  moneyText,
  type CashInput,
  type CashValue,
  type ValueDetail,
  type CashDetail,
  type CashOptions,
  type AllocationDetail,
  type MasterRecord,
} from "@erp/shared";
import {
  TextBox,
  DropDown,
  DatePicker,
  TextArea,
  AmountBox,
  NumeroComprobante,
  useVoucherNumber,
  todayISO,
} from "../controls";
import { ClientSearch } from "../current-account/ClientSearch";
import { ChequeProperties } from "./ChequeProperties";
import { useActiveCash } from "./ActiveCash";
import { ActionToolbar } from "../ui/ActionToolbar";
import { FormSections } from "../ui/FormSections";
import { DataTable } from "../ui/DataTable";
import { Modal } from "../ui/Modal";
import { FormToolbarActions } from "../ui/FormToolbarActions";
import { useInitialFieldFocus } from "../ui/useInitialFieldFocus";
import {
  applyCashAdvance,
  cancelCashAdvance,
  cashOptions,
  cashSave,
} from "../../services/cash-movement";
import { ApiRequestError } from "../../services/http";
import { AllocationPicker } from "./AllocationPicker";
import { ValueEditor, PortfolioPicker, type DraftValue } from "./Values";
import { amount, message } from "./format";
const emptyOptions: CashOptions = {
  comprobantes: [],
  numeradores: [],
  cajas: [],
  aperturas: [],
  cuentas: [],
  bancos: [],
  conceptos: [],
};
export function CashForm({
  detail,
  csrf,
  canWrite,
  onClose,
  onSaved,
  onAdvanceChanged,
  onExpired,
  onCorrection,
  onRelated,
}: {
  detail?: CashDetail;
  csrf: string;
  canWrite: boolean;
  onClose: () => void;
  onSaved: () => void;
  onAdvanceChanged?: (detail: CashDetail) => void;
  onExpired: () => void;
  onCorrection?: (d: CashDetail) => void;
  onRelated: (id: string) => void;
}) {
  const { selected: activeBox, validate: validateBox } = useActiveCash();
  const old = detail?.registro,
    readOnly = Boolean(old),
    formId = useId(),
    heading = useRef<HTMLHeadingElement>(null),
    form = useRef<HTMLFormElement>(null),
    retry = useRef({ body: "", key: "" });
  useInitialFieldFocus(form, heading);
  const [input, setInput] = useState(() => ({
    Comprobante: old?.Comprobante ?? "",
    NumeroComprobante: old?.NumeroComprobante ?? "0",
    Cliente: old?.Cliente ?? "",
    FechaOrigen: old?.FechaOrigen ?? todayISO(),
    CajaSaldo: old?.CajaSaldo ?? activeBox?.IDTabla ?? "",
    Concepto: old?.Concepto ?? null,
    ImporteEfectivo: old?.ImporteEfectivo ?? "0.00",
    ImporteACuenta: old?.ImporteACuenta ?? "0.00",
    Observacion: old?.Observacion ?? null,
  }));
  const [client, setClient] = useState<MasterRecord | null>(null),
    [draftAllocations, setAllocations] = useState<AllocationDetail[]>([]),
    [values, setValues] = useState<DraftValue[]>([]),
    [options, setOptions] = useState(emptyOptions),
    [loading, setLoading] = useState(!old),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [picker, setPicker] = useState(false),
    [undoAdvance, setUndoAdvance] = useState<string | null>(null),
    [undoReason, setUndoReason] = useState(""),
    [advanceError, setAdvanceError] = useState(""),
    [portfolio, setPortfolio] = useState(false),
    [editor, setEditor] = useState<number | null>(null),
    [selectedAllocation, setSelectedAllocation] = useState<string | null>(null),
    [selectedValue, setSelectedValue] = useState<string | null>(null),
    [changePending, setChangePending] = useState<null | (() => void)>(null),
    [clientRevision, setClientRevision] = useState(0),
    [consultingCheque, setConsultingCheque] = useState<string | null>(null);
  const allocations = detail?.afectaciones ?? draftAllocations;
  const originalAdvance =
    old?.Estado === "CONFIRMADO" &&
    !old.CajaMovimientoOrigen &&
    moneyUnits(old.ImporteACuenta) > 0n;
  const canApplyAdvance =
    canWrite && originalAdvance && moneyUnits(old.DisponibleACuenta) > 0n;
  const allocationKey = (a: AllocationDetail) =>
    a.AplicacionAdelanto ? "adelanto-" + a.AplicacionAdelanto : a.CuentaCorriente;
  const selectedApplication = allocations.find(
    (a) => allocationKey(a) === selectedAllocation,
  )?.AplicacionAdelanto;
  function advanceKey(payload: unknown) {
    const body = JSON.stringify(payload);
    if (retry.current.body !== body)
      retry.current = { body, key: crypto.randomUUID() };
    return retry.current.key;
  }
  async function undoApplication() {
    if (!old || !undoAdvance || !undoReason.trim() || busy) return;
    setBusy(true);
    setAdvanceError("");
    try {
      const key = advanceKey(["deshacer", undoAdvance, undoReason.trim()]);
      const updated = await cancelCashAdvance(
        old.IDTabla,
        undoAdvance,
        undoReason.trim(),
        csrf,
        key,
      );
      retry.current = { body: "", key: "" };
      setUndoAdvance(null);
      setSelectedAllocation(null);
      onAdvanceChanged?.(updated);
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 401) onExpired();
      else setAdvanceError(message(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (old) return;
    const request = new AbortController();
    setLoading(true);
    void cashOptions(request.signal)
      .then((d) => {
        if (!request.signal.aborted) {
          setOptions(d);
          validateBox(
            d.aperturas.filter((o) => d.cajas.some((c) => c.Codigo === o.Caja)),
          );
          setInput((current) =>
            current.CajaSaldo &&
            !d.aperturas.some((o) => o.IDTabla === current.CajaSaldo)
              ? { ...current, CajaSaldo: "" }
              : current,
          );
        }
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
  }, [old, revision, onExpired, validateBox]);
  useEffect(() => {
    if (old) return;
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [old]);
  useEffect(() => {
    if (!old)
      setInput((s) => ({
        ...s,
        CajaSaldo: activeBox?.IDTabla ?? "",
        NumeroComprobante: "0",
      }));
  }, [old, activeBox?.IDTabla]);
  const voucher = options.comprobantes.find(
      (c) => c.Codigo === input.Comprobante,
    ),
    sense = voucher?.SentidoFondos ?? old?.Sentido ?? "",
    compatible = options.comprobantes.filter(
      (c) =>
        c.Naturaleza === "CREDITO" &&
        ((c.Cuenta === "COBRAR" && c.SentidoFondos === "INGRESO") ||
          (c.Cuenta === "PAGAR" && c.SentidoFondos === "EGRESO")),
    );
  const numbering = useVoucherNumber(input.Comprobante, options.numeradores, {
    codigo: activeBox?.Caja ?? null,
    apertura: activeBox?.IDTabla ?? null,
  });
  const numberValue = readOnly ? input.NumeroComprobante : numbering.number;
  function change<K extends keyof typeof input>(
    key: K,
    value: (typeof input)[K],
  ) {
    setInput((s) => ({ ...s, [key]: value }));
  }
  function requestChange(commit: () => void) {
    if (allocations.length || input.ImporteACuenta !== "0.00") {
      setChangePending(() => commit);
    } else commit();
  }
  function chooseVoucher(value: string) {
    const next = options.comprobantes.find((c) => c.Codigo === value);
    const commit = () => {
      if (
        next?.Cuenta !== voucher?.Cuenta ||
        next?.SentidoFondos !== voucher?.SentidoFondos
      ) {
        setAllocations([]);
        setValues([]);
        setInput((s) => ({ ...s, ImporteACuenta: "0.00" }));
      }
      setInput((s) => ({
        ...s,
        Comprobante: value,
        NumeroComprobante: "0",
      }));
    };
    if (values.length && next?.SentidoFondos !== sense)
      setChangePending(() => commit);
    else if (next?.Cuenta !== voucher?.Cuenta) requestChange(commit);
    else commit();
  }
  const displayedValues: {
    key: string;
    details: CashValue | ValueDetail;
    type: string;
    bank: string;
    number: string;
    amount: string;
  }[] = old
    ? detail!.valores.map((v, i) => ({
        key: String(i),
        details: v,
        type: v.Tipo,
        bank: v.CuentaNombre ?? v.BancoNombre,
        number: v.Numero,
        amount: v.Importe,
      }))
    : values.map((v, i) => ({
        key: String(i),
        details: v.input,
        type: v.input.Tipo,
        bank: v.bank,
        number: v.number,
        amount: v.amount,
      }));
  const selectedDraft =
    selectedValue === null ? undefined : values[Number(selectedValue)]?.input;
  const selectedExisting =
    selectedValue === null ? undefined : detail?.valores[Number(selectedValue)];
  const selectedChequeId = old
    ? selectedExisting?.Tipo !== "TRANSFERENCIA"
      ? selectedExisting?.IDTabla
      : undefined
    : selectedDraft?.Tipo === "CARTERA"
      ? selectedDraft.Cheque
      : undefined;
  let applied = "0.00",
    own = "0.00",
    third = "0.00",
    net = "0.00",
    media = "0.00",
    difference = "0.00",
    invalid = false;
  try {
    applied = old
      ? moneyText(moneyUnits(old.ImporteTotal) - moneyUnits(old.ImporteACuenta))
      : moneyText(allocations.reduce((s, a) => s + moneyUnits(a.Importe), 0n));
    own = moneyText(
      displayedValues
        .filter((v) => v.type === "TRANSFERENCIA" || v.type === "PROPIO")
        .reduce((s, v) => s + moneyUnits(v.amount), 0n),
    );
    third = moneyText(
      displayedValues
        .filter((v) => v.type === "CARTERA" || v.type === "TERCERO")
        .reduce((s, v) => s + moneyUnits(v.amount), 0n),
    );
    net =
      old?.ImporteTotal ??
      moneyText(moneyUnits(applied) + moneyUnits(input.ImporteACuenta));
    media = moneyText(
      moneyUnits(input.ImporteEfectivo) + moneyUnits(own) + moneyUnits(third),
    );
    difference = moneyText(moneyUnits(media) - moneyUnits(net));
  } catch {
    invalid = true;
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || busy) return;
    setError("");
    if (!client || !input.Comprobante || !input.CajaSaldo) {
      setError("Seleccioná comprobante, cliente y caja abierta.");
      document
        .getElementById(formId + "-general")
        ?.scrollIntoView({ block: "start" });
      return;
    }
    if (invalid || difference !== "0.00") {
      setError(
        "Completá los importes: los medios de pago deben coincidir con el Neto.",
      );
      return;
    }
    const payload: CashInput = {
      ...input,
      NumeroComprobante: numbering.automatic ? "0" : numberValue,
      NumeroAutomatico: numbering.automatic,
      Cliente: String(client.Codigo),
      Afectaciones: allocations.map((a) => ({
        CuentaCorriente: a.CuentaCorriente,
        Importe: a.Importe,
      })),
      Valores: values.map((v) => v.input),
    };
    const body = JSON.stringify(payload);
    if (retry.current.body !== body)
      retry.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    try {
      await cashSave(payload, csrf, retry.current.key);
      onSaved();
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 401) onExpired();
      else {
        setRevision((n) => n + 1);
        setError(
          message(e) +
            (e instanceof ApiRequestError && Object.keys(e.campos).length
              ? " " + Object.values(e.campos).join(" ")
              : ""),
        );
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel record-form cash-form" aria-busy={busy}>
      <div className="form-heading">
        <h2 ref={heading} tabIndex={-1}>
          {old ? "Consultar cobro o pago" : "Nuevo cobro o pago"}
        </h2>
        <FormToolbarActions
          closeAction={
            <button
              className="button secondary"
              disabled={busy}
              onClick={onClose}
            >
              {old ? "Cerrar" : "Cancelar"}
            </button>
          }
        >
          {!old ? (
            <button
              className="button primary"
              form={formId}
              disabled={busy || loading || !input.CajaSaldo}
              type="submit"
            >
              {busy ? "Guardando…" : "Guardar"}
            </button>
          ) : (
            canWrite &&
            old.Estado === "CONFIRMADO" &&
            !old.RevertidoPor &&
            !old.CajaMovimientoOrigen && (
              <button
                className="button danger"
                onClick={() => onCorrection?.(detail!)}
                disabled={!cashCorrection(old, activeBox?.IDTabla ?? null)}
                title={
                  !activeBox
                    ? "Seleccioná una caja abierta."
                    : old.JornadaEstado !== "CERRADO" &&
                        old.CajaSaldo !== activeBox.IDTabla
                      ? "Seleccioná la apertura original para anular."
                      : undefined
                }
              >
                {old.JornadaEstado === "CERRADO" ? "Revertir" : "Anular"}
              </button>
            )
          )}
        </FormToolbarActions>
      </div>
      <form
        ref={form}
        id={formId}
        noValidate
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <fieldset
          className="form-body cash-fields"
          disabled={busy}
          aria-label="Datos del movimiento"
        >
          {error && (
            <p className="notice error" role="alert">
              {error}
              {!old && (
                <button type="button" onClick={() => setRevision((n) => n + 1)}>
                  Actualizar opciones
                </button>
              )}
            </p>
          )}
          {!old && options === emptyOptions && !loading && (
            <button
              type="button"
              className="button secondary"
              onClick={() => setRevision((n) => n + 1)}
            >
              Reintentar opciones
            </button>
          )}
          {old?.Estado === "ANULADO" && (
            <p className="notice">Motivo de anulación: {old.MotivoAnulacion}</p>
          )}
          {old && (old.RevertidoPor || old.CajaMovimientoOrigen) && (
            <p className="notice">
              {old.RevertidoPor
                ? "Este movimiento fue revertido."
                : "Este movimiento es una reversión."}{" "}
              <button
                type="button"
                className="button secondary"
                onClick={() =>
                  onRelated((old.RevertidoPor ?? old.CajaMovimientoOrigen)!)
                }
              >
                Consultar movimiento relacionado
              </button>
            </p>
          )}
          <FormSections
            idPrefix={formId}
            sections={[
              {
                key: "general",
                title: "Datos generales",
                content: (
                  <div className="form-grid cash-general-grid">
                    {old ? (
                      <TextBox
                        label="Comprobante"
                        size="lg"
                        value={old.ComprobanteDescripcion}
                        readOnly
                        onValueChange={() => {}}
                      />
                    ) : (
                      <DropDown
                        label="Comprobante"
                        size="lg"
                        required
                        value={input.Comprobante}
                        loading={loading}
                        disabled={busy}
                        onValueChange={chooseVoucher}
                        options={[
                          { value: "", label: "Seleccioná un comprobante" },
                          ...compatible.map((c) => ({
                            value: c.Codigo,
                            label: c.Descripcion,
                          })),
                        ]}
                      />
                    )}
                    <div className="cash-voucher-summary">
                      <NumeroComprobante
                        label="Número de comprobante"
                        value={numberValue}
                        onValueChange={numbering.onValueChange}
                        readOnly={readOnly}
                        hint={!readOnly ? numbering.notice : undefined}
                        disabled={busy}
                        size="md"
                      />
                      <p className="cash-box-note" role="status">
                        Caja:{" "}
                        {old?.CajaNombre ??
                          (input.CajaSaldo && activeBox
                            ? activeBox.CajaNombre
                            : "Sin caja abierta seleccionada")}
                      </p>
                      {old && (
                        <p className="cash-box-note">
                          Estado: {cashStateLabel(old)}
                        </p>
                      )}
                    </div>
                    {old ? (
                      <TextBox
                        label="Cliente"
                        size="lg"
                        value={old.Cliente + " - " + old.ClienteNombre}
                        readOnly
                        onValueChange={() => {}}
                      />
                    ) : (
                      <ClientSearch
                        key={clientRevision}
                        label="Cliente"
                        required
                        size="lg"
                        value={client}
                        onChange={(value) =>
                          requestChange(() => {
                            setClient(value);
                            setAllocations([]);
                            change("ImporteACuenta", "0.00");
                          })
                        }
                        onExpired={onExpired}
                        disabled={busy}
                      />
                    )}
                    <DatePicker
                      label="Fecha de origen"
                      size="sm"
                      value={input.FechaOrigen}
                      onValueChange={(v) => change("FechaOrigen", v)}
                      readOnly={readOnly}
                      disabled={busy}
                    />
                    {old ? (
                      <TextBox
                        label="Concepto"
                        value={old.ConceptoDescripcion ?? ""}
                        readOnly
                        onValueChange={() => {}}
                      />
                    ) : (
                      <DropDown
                        label="Concepto"
                        value={input.Concepto ?? ""}
                        onValueChange={(v) => change("Concepto", v || null)}
                        disabled={busy}
                        options={[
                          { value: "", label: "Sin concepto" },
                          ...options.conceptos.map((c) => ({
                            value: c.Codigo,
                            label: c.Descripcion,
                          })),
                        ]}
                      />
                    )}
                    <TextArea
                      label="Observaciones"
                      wide
                      value={input.Observacion ?? ""}
                      onValueChange={(v) => change("Observacion", v || null)}
                      readOnly={readOnly}
                      disabled={busy}
                      maxLength={4000}
                    />
                    {!old && !loading && !input.CajaSaldo && (
                      <p className="notice" role="status">
                        No hay una caja abierta seleccionada. Volvé al listado y
                        elegí una desde Administrar caja.
                      </p>
                    )}
                  </div>
                ),
              },
              {
                key: "allocations",
                title: "Afectaciones",
                content: (
                  <>
                    {old && moneyUnits(old.ImporteACuenta) > 0n && (
                      <p className="muted small">
                        {old.Sentido === "INGRESO"
                          ? "Adelanto recibido disponible"
                          : "Anticipo entregado disponible"}
                        {": "}{amount(old.DisponibleACuenta)}
                      </p>
                    )}
                    <DataTable
                      toolbar={(actions) => (
                        <div className="cash-section-toolbar">
                          <h3>Afectaciones</h3>
                          <ActionToolbar
                            labels={{ remove: "Quitar afectación" }}
                            selected={actions.selected}
                            onProperties={actions.onProperties}
                            busy={busy}
                            readOnly={readOnly}
                            filtersActive={false}
                            onDelete={() => {
                              setAllocations((rows) =>
                                rows.filter(
                                  (a) =>
                                    a.CuentaCorriente !== selectedAllocation,
                                ),
                              );
                              setSelectedAllocation(null);
                            }}
                            endActions={[
                              ...(!old || canApplyAdvance
                                ? [{
                                    key: "affect",
                                    label: "Afectar",
                                    icon: "plus" as const,
                                    showLabel: true,
                                    disabled: !old && (!client || !voucher),
                                    onClick: () => setPicker(true),
                                  }]
                                : []),
                              ...(canWrite && originalAdvance && selectedApplication
                                ? [{
                                    key: "undo-advance",
                                    label: "Deshacer aplicación de adelanto",
                                    icon: "trash" as const,
                                    onClick: () => {
                                      setUndoReason("");
                                      setAdvanceError("");
                                      setUndoAdvance(selectedApplication);
                                    },
                                  }]
                                : []),
                            ]}
                          />
                        </div>
                      )}
                      properties={{
                        fields: [
                          {
                            key: "voucher",
                            label: "Comprobante",
                            render: (a) => a.ComprobanteDescripcion,
                          },
                          {
                            key: "number",
                            label: "Número de comprobante",
                            render: (a) => a.NumeroComprobanteTexto,
                          },
                          {
                            key: "date",
                            label: "Fecha",
                            render: (a) => displayDate(a.FechaOrigen),
                          },
                          {
                            key: "original",
                            label: "Importe original",
                            render: (a) => amount(a.ImporteOriginal),
                          },
                          {
                            key: "pending",
                            label: "Pendiente consultado",
                            render: (a) => amount(a.Pendiente),
                          },
                          {
                            key: "amount",
                            label: "Importe afectado",
                            render: (a) => amount(a.Importe),
                          },
                        ],
                      }}
                      caption="Afectaciones del movimiento"
                      rows={allocations}
                      rowKey={allocationKey}
                      rowLabel={(a) => a.NumeroComprobanteTexto}
                      loading={false}
                      selectedKey={selectedAllocation}
                      onSelectionChange={setSelectedAllocation}
                      columns={[
                        {
                          key: "voucher",
                          sort: {
                            value: (a) => a.ComprobanteDescripcion,
                            type: "text",
                          },
                          label: "Comprobante",
                          render: (a) => a.ComprobanteDescripcion,
                        },
                        {
                          key: "number",
                          sort: {
                            value: (a) =>
                              a.NumeroComprobanteTexto.replace("-", ""),
                            type: "number",
                          },
                          label: "Número de comprobante",
                          render: (a) => a.NumeroComprobanteTexto,
                        },
                        {
                          key: "date",
                          sort: { value: (a) => a.FechaOrigen, type: "date" },
                          label: "Fecha",
                          render: (a) => displayDate(a.FechaOrigen),
                        },
                        {
                          key: "amount",
                          sort: { value: (a) => a.Importe, type: "number" },
                          label: "Importe afectado",
                          render: (a) => a.AplicacionAdelanto
                            ? amount(a.Importe) + " · Adelanto"
                            : amount(a.Importe),
                        },
                      ]}
                    />
                  </>
                ),
              },
              {
                key: "values",
                title: "Valores",
                content: (
                  <>
                    <DataTable
                      toolbar={(actions) => (
                        <div className="cash-section-toolbar">
                          <h3>Valores</h3>
                          <ActionToolbar
                            labels={{
                              add: "Agregar valor",
                              edit: "Modificar valor",
                              remove: "Eliminar valor",
                            }}
                            selected={actions.selected}
                            onProperties={actions.onProperties}
                            busy={busy}
                            readOnly={readOnly}
                            filtersActive={false}
                            {...(!old
                              ? {
                                  onAdd: () => setEditor(-1),
                                  addDisabled: !voucher,
                                  onEdit: () =>
                                    setEditor(Number(selectedValue)),
                                  editDisabled:
                                    values[Number(selectedValue)]?.input
                                      .Tipo === "CARTERA",
                                  onDelete: () => {
                                    setValues((s) =>
                                      s.filter(
                                        (_, i) => String(i) !== selectedValue,
                                      ),
                                    );
                                    setSelectedValue(null);
                                  },
                                }
                              : {})}
                            endActions={[
                              ...(!old
                                ? [
                                    {
                                      key: "portfolio",
                                      label: "Seleccionar de cartera",
                                      icon: "values" as const,
                                      showLabel: true,
                                      disabled: sense !== "EGRESO",
                                      onClick: () => setPortfolio(true),
                                    },
                                  ]
                                : []),
                              {
                                key: "cheque",
                                label: "Consultar cheque",
                                icon: "eye",
                                disabled: !selectedChequeId,
                                onClick: () => {
                                  if (selectedChequeId)
                                    setConsultingCheque(selectedChequeId);
                                },
                              },
                            ]}
                          />
                        </div>
                      )}
                      properties={{
                        fields: [
                          {
                            key: "type",
                            label: "Tipo",
                            render: (v) =>
                              v.type === "TRANSFERENCIA"
                                ? "Transferencia"
                                : v.type === "PROPIO"
                                  ? "Cheque propio"
                                  : "Cheque de terceros",
                          },
                          {
                            key: "bank",
                            label: "Banco / Cuenta",
                            render: (v) => v.bank,
                          },
                          {
                            key: "number",
                            label: "Número / Referencia",
                            render: (v) => v.number,
                          },
                          {
                            key: "amount",
                            label: "Importe",
                            render: (v) => amount(v.amount),
                          },
                          {
                            key: "date",
                            label: "Fecha de operación",
                            render: () => displayDate(input.FechaOrigen),
                          },
                          {
                            key: "emission",
                            label: "Emisión",
                            render: (v) =>
                              "Emision" in v.details
                                ? displayDate(v.details.Emision)
                                : null,
                          },
                          {
                            key: "due",
                            label: "Vencimiento",
                            render: (v) =>
                              "Vencimiento" in v.details
                                ? displayDate(v.details.Vencimiento)
                                : null,
                          },
                          {
                            key: "issuer",
                            label: "Librador",
                            render: (v) =>
                              "Librador" in v.details
                                ? String(v.details.Librador ?? "")
                                : null,
                          },
                          {
                            key: "issuerAccount",
                            label: "Cuenta libradora",
                            render: (v) =>
                              "CuentaLibradora" in v.details
                                ? v.details.CuentaLibradora
                                : null,
                          },
                          {
                            key: "document",
                            label: "Documento",
                            render: (v) =>
                              "Documento" in v.details
                                ? String(v.details.Documento ?? "")
                                : null,
                          },
                          {
                            key: "state",
                            label: "Estado",
                            render: (v) =>
                              "Estado" in v.details
                                ? v.details.Estado
                                : "Borrador",
                          },
                        ],
                      }}
                      caption="Valores del movimiento"
                      rows={displayedValues}
                      rowKey={(v) => v.key}
                      rowLabel={(v) => v.number || v.bank}
                      loading={false}
                      selectedKey={selectedValue}
                      onSelectionChange={setSelectedValue}
                      columns={[
                        {
                          key: "type",
                          sort: {
                            value: (v) =>
                              v.type === "TRANSFERENCIA"
                                ? "Transferencia"
                                : v.type === "PROPIO"
                                  ? "Cheque propio"
                                  : "Cheque de terceros",
                            type: "text",
                          },
                          label: "Tipo",
                          render: (v) =>
                            v.type === "TRANSFERENCIA"
                              ? "Transferencia"
                              : v.type === "PROPIO"
                                ? "Cheque propio"
                                : "Cheque de terceros",
                        },
                        {
                          key: "bank",
                          sort: { value: (v) => v.bank, type: "text" },
                          label: "Banco / Cuenta",
                          render: (v) => v.bank,
                        },
                        {
                          key: "number",
                          sort: { value: (v) => v.number, type: "text" },
                          label: "Número / Referencia",
                          render: (v) => v.number || "—",
                        },
                        {
                          key: "amount",
                          sort: { value: (v) => v.amount, type: "number" },
                          label: "Importe",
                          render: (v) => amount(v.amount),
                        },
                      ]}
                    />
                  </>
                ),
              },
              {
                key: "amounts",
                title: "Importes",
                content: (
                  <fieldset className="cash-amounts">
                    <legend>Importes</legend>
                    <div>
                      <h3>Medios de pago</h3>
                      <AmountBox
                        label="Efectivo"
                        value={input.ImporteEfectivo}
                        onValueChange={(v) => change("ImporteEfectivo", v)}
                        readOnly={readOnly}
                        disabled={busy}
                        maxIntegerDigits={16}
                      />
                      <AmountBox
                        label="Propios / Transferencias"
                        value={own}
                        readOnly
                        onValueChange={() => {}}
                      />
                      <AmountBox
                        label="Valores de terceros"
                        value={third}
                        readOnly
                        onValueChange={() => {}}
                      />
                      <AmountBox
                        label="Neto"
                        value={net}
                        readOnly
                        onValueChange={() => {}}
                      />
                    </div>
                    <div>
                      <h3>Aplicación</h3>
                      <AmountBox
                        label={
                          old?.CajaMovimientoOrigen
                            ? "Importe revertido"
                            : "Importe a cobrar/pagar"
                        }
                        value={applied}
                        readOnly
                        onValueChange={() => {}}
                      />
                      <AmountBox
                        label={
                          sense === "EGRESO"
                            ? "Anticipo entregado"
                            : "Adelanto recibido"
                        }
                        value={input.ImporteACuenta}
                        readOnly={readOnly}
                        disabled={busy}
                        maxIntegerDigits={16}
                        onValueChange={(v) => change("ImporteACuenta", v)}
                      />
                      {!old && (
                        <p className="cash-total" role="status">
                          {invalid
                            ? "Completá los importes."
                            : difference === "0.00"
                              ? "Importes coincidentes."
                              : "Diferencia por completar: " +
                                amount(difference)}
                        </p>
                      )}
                    </div>
                  </fieldset>
                ),
              },
            ]}
          />
        </fieldset>
      </form>
      {picker && (old?.Cliente || (client && voucher)) && (
        <AllocationPicker
          client={old?.Cliente ?? String(client?.Codigo)}
          voucher={old?.Comprobante ?? voucher!.Codigo}
          {...(old
            ? { advance: { id: old.IDTabla, available: old.DisponibleACuenta } }
            : { initial: allocations })}
          onClose={() => setPicker(false)}
          onExpired={onExpired}
          onConfirm={async (rows) => {
            if (old) {
              const Afectaciones = rows.map(({ CuentaCorriente, Importe }) => ({
                CuentaCorriente,
                Importe,
              }));
              const key = advanceKey(["aplicar", old.IDTabla, Afectaciones]);
              const updated = await applyCashAdvance(
                old.IDTabla, Afectaciones, csrf, key,
              );
              retry.current = { body: "", key: "" };
              onAdvanceChanged?.(updated);
            } else setAllocations((current) => [...current, ...rows]);
            setPicker(false);
          }}
        />
      )}
      {undoAdvance && (
        <Modal
          title="Deshacer aplicación de adelanto"
          busy={busy}
          onClose={() => setUndoAdvance(null)}
          restoreFocus
        >
          <div className="modal-body">
            <p>
              El importe vuelve a quedar disponible en el adelanto y se reabre
              el pendiente del documento por ese importe.
            </p>
            <TextArea
              label="Motivo"
              value={undoReason}
              onValueChange={setUndoReason}
              maxLength={500}
              disabled={busy}
            />
            {advanceError && (
              <p className="notice error" role="alert">{advanceError}</p>
            )}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => setUndoAdvance(null)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy || !undoReason.trim()}
              onClick={() => void undoApplication()}
            >
              Deshacer aplicación
            </button>
          </div>
        </Modal>
      )}
      {portfolio && (
        <PortfolioPicker
          initial={values}
          onClose={() => setPortfolio(false)}
          onExpired={onExpired}
          onConfirm={(rows) => {
            setValues((s) => [
              ...s.filter((v) => v.input.Tipo !== "CARTERA"),
              ...rows,
            ]);
            setPortfolio(false);
          }}
        />
      )}
      {editor !== null && (
        <ValueEditor
          {...(editor >= 0 ? { initial: values[editor] } : {})}
          sense={sense}
          options={options}
          onClose={() => setEditor(null)}
          onConfirm={(value) => {
            setValues((s) =>
              editor < 0
                ? [...s, value]
                : s.map((v, i) => (i === editor ? value : v)),
            );
            setEditor(null);
          }}
        />
      )}
      {consultingCheque && (
        <ChequeProperties
          id={consultingCheque}
          onClose={() => setConsultingCheque(null)}
          onExpired={onExpired}
        />
      )}
      {changePending && (
        <Modal
          title="Cambiar datos de cabecera"
          busy={false}
          onClose={() => {
            setChangePending(null);
            setClientRevision((n) => n + 1);
          }}
        >
          <div className="modal-body">
            <p>
              El cambio puede descartar las afectaciones, el importe a cuenta y
              los valores incompatibles con la nueva operación.
            </p>
          </div>
          <div className="modal-actions">
            <button
              className="button secondary"
              onClick={() => {
                setChangePending(null);
                setClientRevision((n) => n + 1);
              }}
            >
              Conservar cabecera
            </button>
            <button
              className="button primary"
              onClick={() => {
                changePending();
                setChangePending(null);
              }}
            >
              Aplicar cambio
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
