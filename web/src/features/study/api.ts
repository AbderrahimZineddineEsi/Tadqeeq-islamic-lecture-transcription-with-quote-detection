import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, data } from "../../api/client";
import type { components } from "../../api/schema";
import type { Doc } from "./doc";

export type Study = components["schemas"]["StudySummary"];
export type StudyPageData = Omit<components["schemas"]["StudyPage"], "doc"> & { doc: Doc };
export type NewStudy = { url: string; file: File | null; title: string; sheikh: string };
export type RedoStep = components["schemas"]["RedoIn"]["step"];
export const EXPORTS = ["pdf", "doc", "html", "txt"] as const;

const asPage = (page: components["schemas"]["StudyPage"]) => page as unknown as StudyPageData;
const path = (lecture_id: number) => ({ params: { path: { lecture_id } } });

export const audioUrl = (id: number) => `/api/study/${id}/audio`;
export const videoUrl = (id: number) => `/api/lectures/${id}/media`;
export const exportUrl = (id: number, form: string) => `/api/study/${id}/export/${form}`;

export function useStudies() {
  return useQuery({
    queryKey: ["studies"],
    queryFn: () => data(api.GET("/api/study")),
    refetchInterval: (query) => (query.state.data?.some((s) => s.job && ["queued", "running", "pausing", "cancelling"].includes(s.job.status)) ? 4000 : false),
  });
}

export function useStudyPage(id: number) {
  return useQuery({ queryKey: ["study", id], queryFn: async () => asPage(await data(api.GET("/api/study/{lecture_id}", path(id)))), staleTime: Infinity });
}

export function useCreateStudy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ url, file, title, sheikh }: NewStudy) => {
      if (!file) return data(api.POST("/api/study/link", { body: { url: url.trim(), title: title.trim() || null, sheikh: sheikh.trim(), whisper: "auto" } }));
      const form = new FormData();
      form.append("file", file);
      if (title.trim()) form.append("title", title.trim());
      if (sheikh.trim()) form.append("sheikh", sheikh.trim());
      return data(api.POST("/api/study/upload", { body: {} as never, bodySerializer: () => form }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["studies"] }),
  });
}

/** Continue one that stopped, or do a step again. */
export function useWorkOnStudy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, step }: { id: number; step?: RedoStep }) =>
      data(step ? api.POST("/api/study/{lecture_id}/redo", { ...path(id), body: { step } }) : api.POST("/api/study/{lecture_id}", { ...path(id), body: { whisper: "auto" } })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["studies"] }),
  });
}

export function useDeleteStudy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.DELETE("/api/study/{lecture_id}", path(id)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["studies"] }),
  });
}

export type Change =
  | { kind: "fix"; i: number; j: number; text: string }
  | { kind: "checked"; i: number; right: boolean }
  | { kind: "refuse"; i: number; j: number; right: boolean }
  | { kind: "title"; i: number; title: string | null }
  | { kind: "matn"; text: string }
  | { kind: "quotes" };

/** Every change answers with the whole new page. */
export function useChangeStudy(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: Change) => {
      switch (change.kind) {
        case "fix":
          return asPage(await data(api.POST("/api/study/{lecture_id}/fix", { ...path(id), body: { i: change.i, j: change.j, text: change.text } })));
        case "checked":
          return asPage(await data(api.POST("/api/study/{lecture_id}/checked", { ...path(id), body: { i: change.i, right: change.right } })));
        case "refuse":
          return asPage(await data(api.POST("/api/study/{lecture_id}/refuse", { ...path(id), body: { i: change.i, j: change.j, right: change.right } })));
        case "title":
          return asPage(await data(api.POST("/api/study/{lecture_id}/title", { ...path(id), body: { i: change.i, title: change.title } })));
        case "matn":
          return asPage(await data(api.PUT("/api/study/{lecture_id}/matn", { ...path(id), body: { text: change.text } })));
        case "quotes":
          return asPage(await data(api.POST("/api/study/{lecture_id}/quotes", path(id))));
      }
    },
    onSuccess: (page) => queryClient.setQueryData(["study", id], page),
  });
}

export function useMatn(id: number, enabled: boolean) {
  return useQuery({ queryKey: ["study-matn", id], queryFn: () => data(api.GET("/api/study/{lecture_id}/matn", path(id))), enabled });
}
