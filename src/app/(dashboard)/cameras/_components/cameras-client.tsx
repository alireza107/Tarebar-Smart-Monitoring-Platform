"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { RefreshCw, Upload } from "lucide-react";
import { CameraForm, type CameraFormValues } from "./camera-form";
import { CameraImportDialog } from "./camera-import-dialog";
import { CameraLinksDialog } from "./camera-links-dialog";
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog";
import { streamPath } from "@/modules/camera/stream";
import type { Camera } from "@/modules/camera/types";
import { usePermissions } from "@/hooks/use-permissions";

const statusConfig: Record<string, { label: string; className: string }> = {
  ONLINE: { label: "آنلاین", className: "bg-green-100 text-green-700" },
  OFFLINE: { label: "آفلاین", className: "bg-red-100 text-red-700" },
  UNKNOWN: { label: "نامشخص", className: "bg-gray-100 text-gray-500" },
};

function locationLabel(camera: Camera): string {
  if (camera.booth) return `غرفه ${camera.booth.number}`;
  if (camera.market) return camera.market.name;
  if (camera.field) return camera.field.name;
  return "—";
}

async function fetchCameras(): Promise<Camera[]> {
  const res = await fetch("/api/cameras");
  if (!res.ok) throw new Error("خطا در دریافت دوربین‌ها");
  const json = await res.json();
  return json.data;
}

function toPayload(data: CameraFormValues, mode: "create" | "update") {
  const clearable = mode === "update" ? null : undefined;
  return {
    name: data.name,
    sourceType: data.sourceType,
    path: data.path.trim() || undefined,
    sourceUrl:
      data.sourceType === "RTSP" ? data.sourceUrl.trim() : clearable,
    sourceOnDemand: data.sourceOnDemand,
    status: data.status,
    fieldId: data.fieldId || clearable,
    marketId: data.marketId || clearable,
    boothId: data.boothId || clearable,
  };
}

async function createCamera(data: CameraFormValues): Promise<Camera> {
  const res = await fetch("/api/cameras", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(toPayload(data, "create")),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "خطا در ایجاد دوربین");
  }
  const json = await res.json();
  return json.data;
}

async function updateCamera(
  id: string,
  data: CameraFormValues,
): Promise<Camera> {
  const res = await fetch(`/api/cameras/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(toPayload(data, "update")),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "خطا در ویرایش دوربین");
  }
  const json = await res.json();
  return json.data;
}

async function deleteCamera(id: string): Promise<void> {
  const res = await fetch(`/api/cameras/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("خطا در حذف دوربین");
}

async function syncMediaMtxPaths() {
  const res = await fetch("/api/cameras/sync-mediamtx", { method: "POST" });
  if (!res.ok) throw new Error("خطا در همگام‌سازی مسیرهای MediaMTX");
  const json = await res.json();
  return json.data as { total: number; synced: number; failed: number };
}

export function CamerasClient() {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Camera | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Camera | null>(null);
  const [linksTarget, setLinksTarget] = useState<Camera | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const { can } = usePermissions();
  const canCreate = can("camera", "create");
  const canEdit = can("camera", "update");
  const canDelete = can("camera", "delete");

  const { data: cameras = [], isLoading } = useQuery({
    queryKey: ["cameras"],
    queryFn: fetchCameras,
  });

  const createMutation = useMutation({
    mutationFn: createCamera,
    onSuccess: (camera) => {
      qc.invalidateQueries({ queryKey: ["cameras"] });
      setCreateOpen(false);
      setMutationError(null);
      setLinksTarget(camera);
      toast.success("دوربین ایجاد شد");
    },
    onError: (e: Error) => setMutationError(e.message),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: CameraFormValues }) =>
      updateCamera(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cameras"] });
      setEditTarget(null);
      setMutationError(null);
      toast.success("دوربین به‌روزرسانی شد");
    },
    onError: (e: Error) => setMutationError(e.message),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteCamera,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cameras"] });
      toast.success("دوربین با موفقیت حذف شد");
    },
    onError: () => toast.error("خطا در حذف دوربین"),
  });

  const syncMutation = useMutation({
    mutationFn: syncMediaMtxPaths,
    onSuccess: (data) => {
      toast.success(
        `${data.synced} از ${data.total} مسیر در MediaMTX همگام شد` +
          (data.failed ? ` · ${data.failed} خطا` : ""),
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">دوربین‌ها</h1>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              title="اعمال دوباره مسیرهای ذخیره‌شده روی MediaMTX (بعد از ری‌استارت)"
            >
              <RefreshCw />
              {syncMutation.isPending ? "در حال همگام‌سازی..." : "همگام‌سازی MediaMTX"}
            </Button>
          )}
          {canCreate && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setImportOpen(true)}
              >
                <Upload /> ورود فایل
              </Button>
              <Button
                onClick={() => {
                  setCreateOpen(true);
                  setMutationError(null);
                }}
              >
                + افزودن دوربین
              </Button>
            </>
          )}
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm text-gray-500">در حال بارگذاری...</p>
      ) : cameras.length === 0 ? (
        <p className="text-sm text-gray-500">هیچ دوربینی ثبت نشده است.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>نام</TableHead>
              <TableHead>نوع</TableHead>
              <TableHead>وضعیت</TableHead>
              <TableHead>مکان</TableHead>
              <TableHead>مسیر استریم</TableHead>
              <TableHead>تاریخ ثبت</TableHead>
              {(canEdit || canDelete) && (
                <TableHead className="w-56">عملیات</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {cameras.map((camera) => {
              const status =
                statusConfig[camera.status] ?? statusConfig.UNKNOWN;
              const path =
                camera.mediamtxPath ?? streamPath(camera.streamUrl) ?? "—";
              return (
                <TableRow key={camera.id}>
                  <TableCell className="font-medium">{camera.name}</TableCell>
                  <TableCell className="text-xs">
                    {camera.sourceType === "RTSP" ? "دوربین IP" : "موبایل / Larix"}
                  </TableCell>
                  <TableCell>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.className}`}
                    >
                      {status.label}
                    </span>
                  </TableCell>
                  <TableCell>{locationLabel(camera)}</TableCell>
                  <TableCell
                    className="max-w-50 truncate text-xs text-gray-500"
                    dir="ltr"
                  >
                    {path}
                  </TableCell>
                  <TableCell>
                    {new Date(camera.createdAt).toLocaleDateString("fa-IR")}
                  </TableCell>
                  {(canEdit || canDelete) && (
                    <TableCell>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setLinksTarget(camera)}
                        >
                          لینک‌ها
                        </Button>
                        {canEdit && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditTarget(camera);
                              setMutationError(null);
                            }}
                          >
                            ویرایش
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={deleteMutation.isPending}
                            onClick={() => setDeleteTarget(camera)}
                          >
                            حذف
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      <ConfirmDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        description="آیا از حذف این دوربین مطمئن هستید؟ مسیر آن از MediaMTX هم حذف می‌شود."
        isPending={deleteMutation.isPending}
        onConfirm={() => { if (deleteTarget) deleteMutation.mutate(deleteTarget.id); }}
      />

      <CameraLinksDialog
        camera={linksTarget}
        onOpenChange={(open) => { if (!open) setLinksTarget(null); }}
      />

      <CameraImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => qc.invalidateQueries({ queryKey: ["cameras"] })}
      />

      {/* Create dialog */}
      {canCreate && (
        <Dialog
          open={createOpen}
          onOpenChange={(open) => {
            setCreateOpen(open);
            if (!open) setMutationError(null);
          }}
        >
          <DialogContent className="max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>افزودن دوربین جدید</DialogTitle>
            </DialogHeader>
            {mutationError && createOpen && (
              <p className="text-sm text-red-500">{mutationError}</p>
            )}
            <CameraForm
              onSubmit={(data) => createMutation.mutate(data)}
              onCancel={() => setCreateOpen(false)}
              isPending={createMutation.isPending}
              submitLabel="ایجاد"
            />
          </DialogContent>
        </Dialog>
      )}

      {/* Edit dialog */}
      {canEdit && (
        <Dialog
          open={!!editTarget}
          onOpenChange={(open) => {
            if (!open) {
              setEditTarget(null);
              setMutationError(null);
            }
          }}
        >
          <DialogContent className="max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>ویرایش دوربین</DialogTitle>
            </DialogHeader>
            {mutationError && !!editTarget && (
              <p className="text-sm text-red-500">{mutationError}</p>
            )}
            {editTarget && (
              <CameraForm
                defaultValues={{
                  name: editTarget.name,
                  sourceType: editTarget.sourceType ?? "PUSH",
                  path:
                    editTarget.mediamtxPath ??
                    streamPath(editTarget.streamUrl) ??
                    "",
                  sourceUrl: editTarget.sourceUrl ?? "",
                  sourceOnDemand: editTarget.sourceOnDemand ?? true,
                  status: editTarget.status,
                  fieldId: editTarget.fieldId ?? "",
                  marketId: editTarget.marketId ?? "",
                  boothId: editTarget.boothId ?? "",
                }}
                onSubmit={(data) =>
                  updateMutation.mutate({ id: editTarget.id, data })
                }
                onCancel={() => setEditTarget(null)}
                isPending={updateMutation.isPending}
                submitLabel="ذخیره تغییرات"
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
