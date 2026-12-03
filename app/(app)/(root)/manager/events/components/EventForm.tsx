'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { createEvent, getEvent, updateEvent, EventDto } from '@/services/event-api';
import { reactInviteUrl } from '@/services/event-guest-api';
import { uploadFile } from '@/services/media-api';
import ComponentCard from '@/components/common/ComponentCard';
import PageBreadcrumb from '@/components/common/PageBreadCrumb';
import { Action } from '@/types/actions';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  ImageOff,
  MapPin,
  Save,
  Share2,
  Users,
  X,
} from 'lucide-react';
import { useLoading } from '@/contexts/LoadingContext';
import { useTranslations } from 'next-intl';
import ImageUpload from '@/components/ui/ImageUpload';
import { AppCategoryCode, AppRoutes } from '@/constants';
import Select, { SelectOption } from '@/components/form/Select';
import { getTemplates } from '@/services/template-api';
import { getCategoriesByType, getPublicInviteEffects } from '@/services/manager-api';
import type { InviteEffect } from '@/types/invite-effect';
import type { Category } from '@/types/category';
import EventEffectsPanel from './EventEffectsPanel';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn, mergeImageUrl } from '@/lib/utils';
import LivePreviewPanel from '@/components/eventlab/LivePreviewPanel';
import Image from 'next/image';
import slugify from 'slugify';

const STEPS = [
  { id: 0, key: 'basic' },
  { id: 1, key: 'template' },
  { id: 2, key: 'content' },
  { id: 3, key: 'review' },
] as const;

/** Format API/ISO date for `<input type="datetime-local">` in the browser's local timezone (not UTC). */
function toDatetimeLocalValue(value: string | Date | null | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Parse datetime-local wall time as local, then serialize to ISO UTC for the API. */
function datetimeLocalToIso(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/**
 * ARRAY whose itemSchema is a single IMAGE field (e.g. album: [{ url }]) —
 * render as multi-upload grid + gallery instead of one card per photo.
 */
function getImageGalleryItemKey(itemSchema: Record<string, any> | undefined): string | null {
  if (!itemSchema || typeof itemSchema !== 'object') return null;
  const entries = Object.entries(itemSchema);
  if (entries.length !== 1) return null;
  const [key, field] = entries[0];
  return String(field?.type || '').toLowerCase() === 'image' ? key : null;
}

type TemplateItem = {
  id: string | number;
  name: string;
  slug?: string;
  thumbnailUrl?: string;
  description?: string;
  type?: string;
  data?: Record<string, any> | any[];
};

function getFieldEntries(data: TemplateItem['data']): Array<[string, any]> {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data.map((d: any) => [
      d.fieldKey,
      {
        type: d.fieldType || d.type,
        labelVi: d.labelVi,
        labelEn: d.labelEn,
        placeHolder: d.placeHolder,
        required: d.required,
        itemSchema: d.itemSchema,
        value: d.value ?? d.defaul,
        config: d.config,
      },
    ]);
  }
  return Object.entries(data).filter(([key]) => key !== 'theme');
}

function fieldValue(schemaField: any, eventVal: any) {
  if (eventVal !== undefined && eventVal !== null) {
    if (typeof eventVal === 'object' && !Array.isArray(eventVal) && ('value' in eventVal || 'defaul' in eventVal)) {
      return eventVal.value ?? eventVal.defaul;
    }
    return eventVal;
  }
  return schemaField?.value ?? schemaField?.defaul ?? '';
}

function flattenTheme(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, any>;
  if (obj.tokens && typeof obj.tokens === 'object') {
    const { tokens, ...rest } = obj;
    return { ...flattenTheme(tokens), ...rest };
  }
  if ((obj.type === 'THEME' || obj.type === 'RAW') && obj.value && typeof obj.value === 'object') {
    const { type: _type, id: _id, value, ...rest } = obj;
    return { ...flattenTheme(value), ...rest };
  }
  const { type: _type, id: _id, ...rest } = obj;
  return rest;
}

/** Template theme from either the list shape (`data.theme`) or raw template_data rows, with string JSON parsed. */
function readTemplateTheme(data: TemplateItem['data']): Record<string, unknown> {
  if (!data) return {};
  let raw: any = Array.isArray(data)
    ? data.find((row: any) => row?.fieldKey === 'theme' || row?.fieldType === 'THEME')
    : (data as Record<string, any>).theme;
  if (raw && typeof raw === 'object' && 'fieldKey' in raw) raw = raw.value;
  if (raw && typeof raw === 'object' && typeof raw.value === 'string') raw = raw.value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return flattenTheme(raw);
}

/** Keep only the keys an event really changes, so everything else keeps following the template. */
function themeOverrides(eventTheme: Record<string, unknown>, templateTheme: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(eventTheme)) {
    if (JSON.stringify(value) !== JSON.stringify(templateTheme[key])) out[key] = value;
  }
  return out;
}

/** Flatten eventData for Host live preview (ConfigurableField shape). */
function toPreviewData(
  eventData: Record<string, any> | undefined,
  templateData: TemplateItem['data'],
  coverImageUrl?: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(eventData || {}) };
  if (coverImageUrl) out.coverImage = coverImageUrl;

  for (const [key, schemaField] of getFieldEntries(templateData)) {
    const raw = eventData?.[key];
    const val = fieldValue(schemaField, raw);
    if (schemaField && typeof schemaField === 'object' && schemaField.type) {
      out[key] = {
        type: schemaField.type,
        labelVi: schemaField.labelVi,
        labelEn: schemaField.labelEn,
        value: val,
        config: schemaField.config || {},
      };
    } else {
      out[key] = val;
    }
  }

  const templateTheme = readTemplateTheme(templateData);
  const eventTheme = flattenTheme(eventData?.theme);
  if (Object.keys(templateTheme).length || Object.keys(eventTheme).length) {
    out.theme = { ...templateTheme, ...eventTheme };
  }
  return out;
}

export default function EventForm() {
  const t = useTranslations('EventPage');
  const tUtils = useTranslations('Utils');
  const { navigateTo, back } = useLoading();
  const params = useParams();
  const id = params.id?.toString();

  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [allTemplates, setAllTemplates] = useState<TemplateItem[]>([]);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [effectCatalog, setEffectCatalog] = useState<InviteEffect[]>([]);
  /** Events saved before overrides existed carry a full copy of the template theme; trim it once on load. */
  const pendingThemeTrim = useRef(false);

  const [formData, setFormData] = useState<EventDto>({
    title: '',
    slug: '',
    type: 'WEDDING',
    templateId: '',
    eventDate: '',
    venue: '',
    coverImageUrl: '',
    status: 'DRAFT',
    eventData: {},
  });

  const [typeOptions, setTypeOptions] = useState<SelectOption[]>([
    { value: 'WEDDING', label: t('types.WEDDING') },
    { value: 'EVENT', label: t('types.EVENT') },
    { value: 'BIRTHDAY', label: t('types.BIRTHDAY') },
    { value: 'OTHER', label: t('types.OTHER') },
  ]);

  const statusOptions: SelectOption[] = [
    { value: 'DRAFT', label: t('statuses.DRAFT') },
    { value: 'PUBLISHED', label: t('statuses.PUBLISHED') },
    { value: 'CANCELLED', label: t('statuses.CANCELLED') },
    { value: 'COMPLETED', label: t('statuses.COMPLETED') },
  ];

  const stepLabels = [t('steps.basic'), t('steps.template'), t('steps.content'), t('steps.review')];

  useEffect(() => {
    getCategoriesByType(AppCategoryCode.TemplateType.code)
      .then((cats: Category[]) => {
        const active = (cats || []).filter((c) => c.isActive !== false && c.code);
        if (!active.length) return;
        setTypeOptions(active.map((c) => ({ value: c.code, label: c.name })));
        setFormData((prev) => {
          if (active.some((c) => c.code === prev.type)) return prev;
          return { ...prev, type: active[0].code as EventDto['type'] };
        });
      })
      .catch(() => undefined);

    getTemplates({ size: 100 })
      .then((res) => {
        const items = (res.data || []) as TemplateItem[];
        setAllTemplates(items);
      })
      .catch(console.error);
    getPublicInviteEffects().then(setEffectCatalog).catch(console.error);

    if (id) loadEvent(id);
  }, [id]);

  // The public landing links "Dùng mẫu này" here as `?template=<slug>`.
  const presetTemplate = useRef<string | null>(null);
  useEffect(() => {
    if (!id) presetTemplate.current = new URLSearchParams(window.location.search).get('template');
  }, [id]);
  useEffect(() => {
    const slug = presetTemplate.current;
    if (!slug || !allTemplates.length || formData.templateId) return;
    presetTemplate.current = null;
    const match = allTemplates.find((tpl) => tpl.slug === slug);
    if (match) applyTemplate(String(match.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTemplates]);

  const loadEvent = async (eventId: string) => {
    try {
      const data = await getEvent(eventId);
      pendingThemeTrim.current = true;
      setFormData({
        title: data.title,
        slug: data.slug || '',
        type: data.type || 'EVENT',
        templateId: data.templateId?.id || data.templateId || data.template?.id || '',
        eventDate: toDatetimeLocalValue(data.eventDate),
        venue: data.venue || '',
        coverImageUrl: data.coverImageUrl || '',
        status: data.status || 'DRAFT',
        eventData: data.eventData || {},
      });
    } catch {
      toast.error(t('messages.loadError'));
    }
  };

  const selectedTemplate = allTemplates.find((tpl) => String(tpl.id) === String(formData.templateId));
  const templateTheme = useMemo(() => readTemplateTheme(selectedTemplate?.data), [selectedTemplate]);
  const eventTheme = useMemo(() => flattenTheme(formData.eventData?.theme), [formData.eventData]);

  useEffect(() => {
    if (!pendingThemeTrim.current || !selectedTemplate || !formData.eventData?.theme) return;
    pendingThemeTrim.current = false;
    setEventTheme(themeOverrides(flattenTheme(formData.eventData.theme), templateTheme));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTemplate, formData.eventData, templateTheme]);

  const previewData = useMemo(
    () =>
      toPreviewData(
        formData.eventData,
        selectedTemplate?.data,
        formData.coverImageUrl || undefined,
      ),
    [formData.eventData, formData.coverImageUrl, selectedTemplate],
  );

  const inviteUrl = reactInviteUrl(formData.slug);

  const handleDynamicImageUpload = async (file: File | null, onUploadSuccess: (url: string) => void) => {
    if (!file) {
      onUploadSuccess('');
      return;
    }
    try {
      toast.info(t('messages.uploading'), { id: 'upload-image' });
      const uploaded = await uploadFile(file);
      const url = uploaded.url || uploaded.publicRelativePath || '';
      onUploadSuccess(url);
      toast.success(t('messages.uploadSuccess'), { id: 'upload-image' });
    } catch {
      toast.error(t('messages.uploadError'), { id: 'upload-image' });
    }
  };

  const handleDynamicImagesUpload = async (
    files: File[] | null,
    onUploadSuccess: (urls: string[]) => void,
  ) => {
    if (!files?.length) return;
    try {
      toast.info(t('messages.uploading'), { id: 'upload-images' });
      const uploaded = await Promise.all(files.map((file) => uploadFile(file)));
      const urls = uploaded
        .map((item) => item.url || item.publicRelativePath || '')
        .filter(Boolean);
      onUploadSuccess(urls);
      toast.success(t('messages.uploadSuccess'), { id: 'upload-images' });
    } catch {
      toast.error(t('messages.uploadError'), { id: 'upload-images' });
    }
  };

  // Slug được backend sinh từ title (không nhập tay); đây chỉ là bản xem trước.
  const slugPreview = slugify(formData.title || '', { lower: true, strict: true, locale: 'vi' });

  const validateBasic = () => {
    const errors: Record<string, string> = {};
    if (!formData.title?.trim()) errors.title = t('validation.titleRequired');
    else if (!slugPreview) errors.title = t('validation.slugRequired');
    setFormErrors(errors);
    if (Object.keys(errors).length) {
      toast.error(t('validation.validationError'));
      return false;
    }
    return true;
  };

  const goNext = () => {
    if (step === 0 && !validateBasic()) return;
    if (step === 1 && !formData.templateId) {
      toast.error(t('validation.templateRequired'));
      return;
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const goPrev = () => setStep((s) => Math.max(s - 1, 0));

  const applyTemplate = (templateId: string) => {
    const template = allTemplates.find((tpl) => String(tpl.id) === templateId);
    const initialData = { ...(formData.eventData || {}) };

    getFieldEntries(template?.data).forEach(([fieldKey, d]) => {
      if (initialData[fieldKey] === undefined && d?.value !== undefined && d?.value !== null) {
        let val = d.value;
        if (d.type === 'json' || d.type === 'textarea' || d.type === 'RAW') {
          if (typeof val === 'string') {
            try {
              val = JSON.parse(val);
            } catch {
              /* keep */
            }
          }
        }
        initialData[fieldKey] = val;
      }
    });

    setFormData({
      ...formData,
      templateId,
      type: (template?.type as EventDto['type']) || formData.type,
      eventData: initialData,
    });
  };

  const setEventTheme = (next: Record<string, unknown>) => {
    setFormData((prev) => {
      const eventData = { ...(prev.eventData || {}) };
      if (Object.keys(next).length) eventData.theme = next;
      else delete eventData.theme;
      return { ...prev, eventData };
    });
  };

  const setEventField = (fieldKey: string, value: unknown) => {
    setFormData({
      ...formData,
      eventData: { ...(formData.eventData || {}), [fieldKey]: value },
    });
  };

  const handleSubmit = async () => {
    if (!validateBasic()) {
      setStep(0);
      return;
    }
    if (!formData.templateId) {
      toast.error(t('validation.templateRequired'));
      setStep(1);
      return;
    }

    setLoading(true);
    try {
      let coverImageUrl = formData.coverImageUrl;
      if (selectedFile) {
        const uploaded = await uploadFile(selectedFile);
        coverImageUrl = uploaded.url || uploaded.publicRelativePath || coverImageUrl;
      }

      const { slug: _slug, ...rest } = formData;
      const payload = {
        ...rest,
        coverImageUrl,
        eventDate: datetimeLocalToIso(formData.eventDate ?? ''),
      };

      if (id) {
        await updateEvent(id, payload);
        toast.success(t('messages.updateSuccess'));
      } else {
        await createEvent(payload);
        toast.success(t('messages.createSuccess'));
      }
      navigateTo(AppRoutes.Manager.Events);
    } catch {
      toast.error(id ? t('messages.updateError') : t('messages.createError'));
    } finally {
      setLoading(false);
    }
  };

  const actions: Action[] = [
    {
      icon: <Save className="mr-2 h-4 w-4" />,
      onClick: handleSubmit,
      title: tUtils('save'),
      isLoading: loading,
    },
    {
      icon: <X className="mr-2 h-4 w-4" />,
      onClick: () => back(),
      title: tUtils('cancel'),
      variant: 'outline',
    },
  ];

  const fieldEntries = getFieldEntries(selectedTemplate?.data);

  return (
    <div>
      <PageBreadcrumb pageTitle={id ? t('updateEvent') : t('addEvent')} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <ComponentCard title={id ? t('updateEvent') : t('addEvent')} listAction={actions}>
          {/* Steps */}
          <ol className="mb-8 grid gap-2 sm:grid-cols-4">
            {STEPS.map((s, index) => {
              const active = index === step;
              const done = index < step;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setStep(index)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left transition-colors',
                      active && 'border-teal-600 bg-teal-400 text-white',
                      done && !active && 'border-emerald-200 bg-emerald-50 text-emerald-900',
                      !active && !done && 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50',
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                        active && 'bg-blue-600 text-white',
                        done && !active && 'bg-emerald-600 text-white',
                        !active && !done && 'bg-stone-100 text-stone-500',
                      )}
                    >
                      {done ? <Check className="h-3.5 w-3.5" /> : index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[10px] uppercase tracking-wider opacity-70">
                        {t('step')} {index + 1}
                      </span>
                      <span className="block truncate text-sm font-medium">{stepLabels[index]}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          {/* Step 1 — Basics */}
          {step === 0 && (
            <div className="grid max-w-3xl gap-5">
              <p className="text-sm text-stone-500">{t('steps.basicHint')}</p>
              <div>
                <Label className="mb-2">{t('title')}</Label>
                <Input
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder={t('titlePlaceholder')}
                />
                {formErrors.title && <p className="mt-1 text-sm text-red-500">{formErrors.title}</p>}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label className="mb-2">{t('slug')}</Label>
                  <Input
                    value={slugPreview}
                    readOnly
                    disabled
                    className="font-mono"
                    placeholder="minh-anh-hoang-nam"
                  />
                  <p className="mt-1 text-xs text-stone-500">{t('slugHint', { slug: slugPreview || 'slug' })}</p>
                </div>
                <div>
                  <Label className="mb-2">{t('eventDate')}</Label>
                  <Input
                    type="datetime-local"
                    value={formData.eventDate}
                    onChange={(e) => setFormData({ ...formData, eventDate: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label className="mb-2">{t('venue')}</Label>
                <Input
                  value={formData.venue}
                  onChange={(e) => setFormData({ ...formData, venue: e.target.value })}
                  placeholder={t('venuePlaceholder')}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label className="mb-2">{t('type')}</Label>
                  <Select
                    options={typeOptions}
                    value={formData.type as string}
                    onChange={(value) =>
                      setFormData({
                        ...formData,
                        type: (Array.isArray(value) ? value[0] : value) as EventDto['type'],
                      })
                    }
                  />
                </div>
                <div>
                  <Label className="mb-2">{t('status')}</Label>
                  <Select
                    options={statusOptions}
                    value={formData.status as string}
                    onChange={(value) =>
                      setFormData({
                        ...formData,
                        status: (Array.isArray(value) ? value[0] : value) as EventDto['status'],
                      })
                    }
                  />
                </div>
              </div>
              <div>
                <Label className="mb-2">{t('cover')}</Label>
                <ImageUpload
                  value={formData.coverImageUrl}
                  onChange={(file) => setSelectedFile(Array.isArray(file) ? file[0] : file)}
                />
              </div>
            </div>
          )}

          {/* Step 2 — Template */}
          {step === 1 && (
            <div className="space-y-4">
              <p className="text-sm text-stone-500">{t('steps.templateHint')}</p>
              {allTemplates.length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-6 py-10 text-center text-sm text-stone-500">
                  {t('emptyTemplates')}
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {allTemplates.map((tpl) => {
                    const active = String(tpl.id) === String(formData.templateId);
                    return (
                      <button
                        key={String(tpl.id)}
                        type="button"
                        onClick={() => applyTemplate(String(tpl.id))}
                        className={cn(
                          'overflow-hidden rounded-xl border text-left transition',
                          active
                            ? 'border-stone-900 ring-2 ring-stone-900/20'
                            : 'border-stone-200 hover:border-stone-400',
                        )}
                      >
                        <div className="relative aspect-[4/3] bg-stone-100">
                          {tpl.thumbnailUrl ? (
                            <Image
                              src={mergeImageUrl(tpl.thumbnailUrl)}
                              alt={tpl.name}
                              fill
                              unoptimized
                              className="object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center text-stone-400">
                              <ImageOff className="h-8 w-8" />
                            </div>
                          )}
                          {active && (
                            <span className="absolute right-2 top-2 rounded-full bg-stone-900 px-2 py-0.5 text-[10px] font-medium text-white">
                              {t('selected')}
                            </span>
                          )}
                        </div>
                        <div className="space-y-1 p-3">
                          <div className="font-medium text-stone-900">{tpl.name}</div>
                          <code className="text-[11px] text-stone-500">{tpl.slug || '—'}</code>
                          {tpl.description ? (
                            <p className="line-clamp-2 text-xs text-stone-500">{tpl.description}</p>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Step 3 — Content slots */}
          {step === 2 && (
            <div className="space-y-4">
              <p className="text-sm text-stone-500">{t('steps.contentHint')}</p>
              {selectedTemplate ? (
                <EventEffectsPanel
                  catalog={effectCatalog}
                  templateTheme={templateTheme}
                  overrides={eventTheme}
                  onChange={setEventTheme}
                />
              ) : null}
              {!selectedTemplate ? (
                <p className="text-sm text-amber-700">{t('pickTemplateFirst')}</p>
              ) : fieldEntries.length === 0 ? (
                <p className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-4 py-8 text-center text-sm text-stone-500">
                  {t('emptySlots')}
                </p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {fieldEntries.map(([fieldKey, schemaField]) => {
                    const isJson =
                      schemaField.type?.toLowerCase() === 'json' ||
                      schemaField.type?.toLowerCase() === 'textarea' ||
                      schemaField.type?.toLowerCase() === 'text_array' ||
                      schemaField.type?.toLowerCase() === 'raw';
                    const isArray = schemaField.type?.toLowerCase() === 'array';
                    const val = fieldValue(schemaField, formData.eventData?.[fieldKey]);
                    const fieldLabel =
                      schemaField.labelVi || schemaField.labelEn || schemaField.config?.display || fieldKey;

                    if (isArray) {
                      const arrayItems = Array.isArray(val) ? val : [];
                      const galleryKey = getImageGalleryItemKey(schemaField.itemSchema);
                      const galleryUrls = galleryKey
                        ? arrayItems
                            .map((item: any) =>
                              typeof item === 'string' ? item : item?.[galleryKey] || '',
                            )
                            .filter(Boolean)
                        : [];

                      return (
                        <div
                          key={fieldKey}
                          className="space-y-4 rounded-xl border border-stone-200 bg-stone-50/60 p-4 sm:col-span-2"
                        >
                          <Label className="text-base font-semibold text-stone-800">{fieldLabel}</Label>
                          {galleryKey ? (
                            <ImageUpload
                              multiple
                              maxImages={40}
                              value={galleryUrls}
                              onChange={(files) => {
                                void handleDynamicImagesUpload(files, (urls) => {
                                  setEventField(fieldKey, [
                                    ...arrayItems,
                                    ...urls.map((url) => ({ [galleryKey]: url })),
                                  ]);
                                });
                              }}
                              onUrlsChange={(urls) => {
                                setEventField(
                                  fieldKey,
                                  urls.map((url) => ({ [galleryKey]: url })),
                                );
                              }}
                            />
                          ) : (
                            <>
                              {arrayItems.map((item: any, itemIdx: number) => (
                                <div key={itemIdx} className="relative rounded-lg border bg-white p-4 shadow-sm">
                                  <button
                                    type="button"
                                    className="absolute right-2 top-2 text-red-500"
                                    onClick={() => {
                                      const next = [...arrayItems];
                                      next.splice(itemIdx, 1);
                                      setEventField(fieldKey, next);
                                    }}
                                  >
                                    <X className="h-4 w-4" />
                                  </button>
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    {Object.entries(schemaField.itemSchema || {}).map(
                                      ([subKey, subField]: [string, any]) => (
                                        <div key={subKey}>
                                          <Label className="mb-1 block text-xs">
                                            {subField.labelVi || subField.labelEn || subKey}
                                          </Label>
                                          {subField.type?.toLowerCase() === 'image' ? (
                                            <ImageUpload
                                              value={item[subKey] || ''}
                                              onChange={(file) => {
                                                handleDynamicImageUpload(
                                                  Array.isArray(file) ? file[0] : file,
                                                  (url) => {
                                                    const next = [...arrayItems];
                                                    next[itemIdx] = { ...next[itemIdx], [subKey]: url };
                                                    setEventField(fieldKey, next);
                                                  },
                                                );
                                              }}
                                            />
                                          ) : (
                                            <Input
                                              className="h-9 text-sm"
                                              value={item[subKey] || ''}
                                              onChange={(e) => {
                                                const next = [...arrayItems];
                                                next[itemIdx] = {
                                                  ...next[itemIdx],
                                                  [subKey]: e.target.value,
                                                };
                                                setEventField(fieldKey, next);
                                              }}
                                            />
                                          )}
                                        </div>
                                      ),
                                    )}
                                  </div>
                                </div>
                              ))}
                              <button
                                type="button"
                                className="text-sm font-medium text-stone-700"
                                onClick={() => {
                                  const empty: Record<string, any> = {};
                                  Object.keys(schemaField.itemSchema || {}).forEach((k) => {
                                    empty[k] = '';
                                  });
                                  setEventField(fieldKey, [...arrayItems, empty]);
                                }}
                              >
                                + {t('addItem')} {fieldLabel}
                              </button>
                            </>
                          )}
                        </div>
                      );
                    }

                    const displayVal =
                      isJson && typeof val === 'object' ? JSON.stringify(val, null, 2) : val ?? '';

                    return (
                      <div key={fieldKey} className={isJson ? 'sm:col-span-2' : ''}>
                        <Label className="flex items-center gap-1">
                          {fieldLabel}
                          {schemaField.required ? <span className="text-red-500">*</span> : null}
                        </Label>
                        {isJson ? (
                          <Textarea
                            className="mt-1 min-h-[120px]"
                            value={String(displayVal)}
                            placeholder={schemaField.placeHolder || ''}
                            onChange={(e) => {
                              let newVal: any = e.target.value;
                              try {
                                newVal = JSON.parse(e.target.value);
                              } catch {
                                /* keep string */
                              }
                              setEventField(fieldKey, newVal);
                            }}
                          />
                        ) : schemaField.type?.toLowerCase() === 'image' ? (
                          <div className="mt-1">
                            <ImageUpload
                              value={String(displayVal || '')}
                              onChange={(file) => {
                                handleDynamicImageUpload(Array.isArray(file) ? file[0] : file, (url) => {
                                  setEventField(fieldKey, url);
                                });
                              }}
                            />
                          </div>
                        ) : (
                          <Input
                            className="mt-1"
                            type={
                              String(schemaField.type || '').toLowerCase() === 'date'
                                ? 'datetime-local'
                                : 'text'
                            }
                            value={String(displayVal ?? '')}
                            placeholder={schemaField.placeHolder || ''}
                            onChange={(e) => setEventField(fieldKey, e.target.value)}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Step 4 — Review */}
          {step === 3 && (
            <div className="grid max-w-3xl gap-4">
              <p className="text-sm text-stone-500">{t('steps.reviewHint')}</p>
              <div className="divide-y rounded-xl border border-stone-200">
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-3">
                  <span className="text-sm text-stone-500">{t('title')}</span>
                  <span className="text-sm font-medium sm:col-span-2">{formData.title || '—'}</span>
                </div>
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-3">
                  <span className="text-sm text-stone-500">{t('slug')}</span>
                  <span className="font-mono text-sm sm:col-span-2">{slugPreview || '—'}</span>
                </div>
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-3">
                  <span className="flex items-center gap-1 text-sm text-stone-500">
                    <Calendar className="h-3.5 w-3.5" /> {t('eventDate')}
                  </span>
                  <span className="text-sm sm:col-span-2">
                    {formData.eventDate
                      ? new Date(formData.eventDate).toLocaleString()
                      : '—'}
                  </span>
                </div>
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-3">
                  <span className="flex items-center gap-1 text-sm text-stone-500">
                    <MapPin className="h-3.5 w-3.5" /> {t('venue')}
                  </span>
                  <span className="text-sm sm:col-span-2">{formData.venue || '—'}</span>
                </div>
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-3">
                  <span className="text-sm text-stone-500">{t('template')}</span>
                  <span className="text-sm sm:col-span-2">
                    {selectedTemplate?.name || '—'}{' '}
                    {selectedTemplate?.slug ? (
                      <code className="text-xs text-stone-500">({selectedTemplate.slug})</code>
                    ) : null}
                  </span>
                </div>
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-3">
                  <span className="text-sm text-stone-500">{t('status')}</span>
                  <span className="sm:col-span-2">
                    <Badge variant={formData.status === 'PUBLISHED' ? 'default' : 'secondary'}>
                      {statusOptions.find((o) => o.value === formData.status)?.label || formData.status}
                    </Badge>
                  </span>
                </div>
              </div>

              {inviteUrl ? (
                <div className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm">
                  <div className="mb-1 flex items-center gap-2 font-medium text-stone-800">
                    <Share2 className="h-4 w-4" /> {t('publicInvite')}
                  </div>
                  <a
                    href={inviteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all text-stone-600 underline"
                  >
                    {inviteUrl}
                  </a>
                </div>
              ) : null}

              {id ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigateTo(`${AppRoutes.Manager.Events}/${id}/guests`)}
                >
                  <Users className="mr-2 h-4 w-4" />
                  {t('manageGuests')}
                </Button>
              ) : null}
            </div>
          )}

          <div className="mt-8 flex items-center justify-between border-t border-stone-200 pt-4">
            <Button type="button" variant="outline" disabled={step === 0} onClick={goPrev}>
              <ChevronLeft className="mr-1 h-4 w-4" />
              {t('prevStep')}
            </Button>
            {step < STEPS.length - 1 ? (
              <Button type="button" onClick={goNext}>
                {t('nextStep')}
                <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            ) : (
              <Button type="button" onClick={handleSubmit} disabled={loading}>
                <Save className="mr-2 h-4 w-4" />
                {tUtils('save')}
              </Button>
            )}
          </div>
        </ComponentCard>

        <aside className="xl:sticky xl:top-4 xl:self-start">
          <div className="rounded-xl border border-stone-200 bg-stone-50 p-4">
            <LivePreviewPanel
              templateId={selectedTemplate?.slug || 'wedding-basic'}
              title={formData.title || 'Event preview'}
              slug={formData.slug || 'preview'}
              data={previewData}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}
