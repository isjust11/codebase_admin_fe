import { useEffect, useMemo, useRef, useState } from "react";
import { useDropzone } from "react-dropzone";
import { ChevronLeft, ChevronRight, Eye, Plus, X } from "lucide-react";
import { Button } from "./button";
import { Dialog, DialogContent } from "./dialog";
import { mergeImageUrl } from "@/lib/utils";
import { useTranslations } from "next-intl";

type BaseImageUploadProps = {
  label?: string;
  placeholder?: string;
  className?: string;
  maxImages?: number;
  /** Inject a File from outside (e.g. live-preview capture) into the local preview slot. */
  injectFile?: File | null;
};

type SingleImageUploadProps = BaseImageUploadProps & {
  value?: string;
  multiple?: false;
  onChange: (value: File | null) => void;
};

type MultipleImageUploadProps = BaseImageUploadProps & {
  value?: string | string[];
  multiple: true;
  /** Newly selected files for the parent to upload. */
  onChange: (value: File[] | null) => void;
  /** Remaining remote URLs after the user removes images from the grid. */
  onUrlsChange?: (urls: string[]) => void;
};

type ImageUploadProps = SingleImageUploadProps | MultipleImageUploadProps;

type ImageItem = {
  id: string;
  /** Display URL (may be blob: or absolute CDN). */
  url: string;
  /** Original remote path/URL to persist. */
  sourceUrl: string;
  origin: "remote" | "local";
  file?: File;
};

const createInitialItems = (value?: string | string[]): ImageItem[] => {
  if (!value) return [];
  const items = Array.isArray(value) ? value : [value];

  return items.filter(Boolean).map((url, index) => ({
    id: `remote-${index}-${url}`,
    url: mergeImageUrl(url),
    sourceUrl: url,
    origin: "remote" as const,
  }));
};

const valueKey = (value?: string | string[]) =>
  Array.isArray(value) ? value.filter(Boolean).join("|") : value || "";

const ImageUpload = (props: ImageUploadProps) => {
  const tUtils = useTranslations("Utils");
  const tImage = useTranslations("ImageUpload");

  const {
    value,
    onChange,
    label,
    placeholder: placeholderProp,
    className = "",
    maxImages = 10,
    injectFile = null,
  } = props;

  const onUrlsChange = props.multiple === true ? props.onUrlsChange : undefined;
  const placeholder = placeholderProp ?? tUtils("dropFile");
  const isMultiple = props.multiple === true;

  const [remoteImages, setRemoteImages] = useState<ImageItem[]>(() => createInitialItems(value));
  const [localImages, setLocalImages] = useState<ImageItem[]>([]);
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null);
  /** Skip onChange(null) when locals are cleared because `value` synced from parent. */
  const skipEmptyEmitRef = useRef(false);
  const lastInjectKeyRef = useRef<string>("");

  useEffect(() => {
    setRemoteImages(createInitialItems(value));
    // Parent persisted a remote URL — drop local/blob previews so they don't cover it.
    skipEmptyEmitRef.current = true;
    setLocalImages((prev) => {
      prev.forEach((item) => {
        if (item.origin === "local") URL.revokeObjectURL(item.url);
      });
      return [];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueKey(value)]);

  useEffect(() => {
    if (!injectFile || isMultiple) return;

    const injectKey = `${injectFile.name}-${injectFile.size}-${injectFile.lastModified}`;
    if (lastInjectKeyRef.current === injectKey) return;
    lastInjectKeyRef.current = injectKey;

    const url = URL.createObjectURL(injectFile);
    const injected: ImageItem = {
      id: `inject-${injectKey}`,
      url,
      sourceUrl: "",
      origin: "local",
      file: injectFile,
    };

    setLocalImages((prev) => {
      prev.forEach((item) => {
        if (item.origin === "local") URL.revokeObjectURL(item.url);
      });
      return [injected];
    });
    // Notify parent immediately (don't wait for localImages effect).
    onChange(injectFile as never);
    // Blob lifetime is owned by localImages (revoked on replace / value sync / unmount).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [injectFile, isMultiple]);

  const images = useMemo(() => {
    if (isMultiple) return [...remoteImages, ...localImages];
    return localImages.length > 0 ? localImages : remoteImages;
  }, [isMultiple, localImages, remoteImages]);

  const totalImages = isMultiple
    ? remoteImages.length + localImages.length
    : images.length;

  // Skip the initial empty emit so parent File state (e.g. capture inject) is not wiped.
  const hasEmittedLocalRef = useRef(false);
  useEffect(() => {
    if (!hasEmittedLocalRef.current && localImages.length === 0) {
      hasEmittedLocalRef.current = true;
      return;
    }
    hasEmittedLocalRef.current = true;

    if (localImages.length === 0) {
      if (skipEmptyEmitRef.current) {
        skipEmptyEmitRef.current = false;
        return;
      }
      onChange(null as never);
      return;
    }

    const files = localImages
      .map((item) => item.file)
      .filter((file): file is File => Boolean(file));
    if (!files.length) return;

    if (isMultiple) onChange(files as never);
    else onChange((files[0] ?? null) as never);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localImages]);

  const handleDrop = (acceptedFiles: File[]) => {
    if (!acceptedFiles.length) return;

    if (isMultiple) {
      const availableSlots = Math.max(maxImages - totalImages, 0);
      if (!availableSlots) return;

      const filesToAdd = acceptedFiles.slice(0, availableSlots);
      const newItems = filesToAdd.map((file, index) => ({
        id: `local-${file.name}-${Date.now()}-${index}`,
        url: URL.createObjectURL(file),
        sourceUrl: "",
        origin: "local" as const,
        file,
      }));

      setLocalImages((prev) => [...prev, ...newItems]);
      onChange(filesToAdd as never);
      return;
    }

    const file = acceptedFiles[0];
    const newItem: ImageItem = {
      id: `local-${file.name}-${Date.now()}`,
      url: URL.createObjectURL(file),
      sourceUrl: "",
      origin: "local",
      file,
    };

    setLocalImages((prev) => {
      prev.forEach((item) => {
        if (item.origin === "local") URL.revokeObjectURL(item.url);
      });
      return [newItem];
    });
    onChange(file as never);
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: handleDrop,
    accept: {
      "image/png": [],
      "image/jpeg": [],
      "image/webp": [],
      "image/svg+xml": [],
    },
    multiple: isMultiple,
    disabled: isMultiple && totalImages >= maxImages,
  });

  const handleRemoveImage = (image: ImageItem) => {
    if (image.origin === "local") {
      URL.revokeObjectURL(image.url);
      setLocalImages((prev) => {
        const next = prev.filter((item) => item.id !== image.id);
        if (!isMultiple) onChange(null as never);
        return next;
      });
    } else {
      setRemoteImages((prev) => {
        const next = prev.filter((item) => item.id !== image.id);
        if (isMultiple) {
          onUrlsChange?.(next.map((item) => item.sourceUrl).filter(Boolean));
        } else {
          onChange(null as never);
        }
        return next;
      });
    }

    if (galleryIndex !== null && images[galleryIndex]?.id === image.id) {
      setGalleryIndex(null);
    }
  };

  const canAddMore = isMultiple ? totalImages < maxImages : true;
  const showGallery = galleryIndex !== null && images[galleryIndex];

  const handlePrev = () => {
    if (!showGallery || galleryIndex === null) return;
    setGalleryIndex(galleryIndex === 0 ? images.length - 1 : (galleryIndex - 1 + images.length) % images.length);
  };

  const handleNext = () => {
    if (!showGallery || galleryIndex === null) return;
    setGalleryIndex((galleryIndex + 1) % images.length);
  };

  useEffect(() => {
    return () => {
      localImages.forEach((image) => {
        if (image.origin === "local") URL.revokeObjectURL(image.url);
      });
    };
  }, [localImages]);

  const renderDropContent = () => (
    <div className="dz-message m-0! flex flex-col items-center">
      <div className="mb-[22px] flex justify-center">
        <div className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-400">
          <Plus className="h-8 w-8" />
        </div>
      </div>
      <h4 className="mb-3 font-semibold text-gray-800 text-theme-xl dark:text-white/90">
        {isDragActive ? tUtils("dropFile") : placeholder}
      </h4>
      <span className="mb-5 block w-full max-w-[290px] text-center text-sm text-gray-700 dark:text-gray-400">
        {tUtils("dragAndDropFile")}
      </span>
      <span className="text-theme-sm font-medium text-brand-500 underline">{tUtils("selectImage")}</span>
    </div>
  );

  const renderEmptyState = () => (
    <div
      {...getRootProps()}
      className={`dropzone cursor-pointer rounded-xl border border-dashed p-7 transition lg:p-10 ${
        isDragActive
          ? "border-brand-500 bg-gray-100 dark:bg-gray-800"
          : "border-gray-300 bg-gray-50 dark:border-gray-700 dark:bg-gray-900"
      }`}
      id="image-upload"
    >
      <input {...getInputProps()} />
      {renderDropContent()}
    </div>
  );

  const renderAddTile = () => (
    <div
      {...getRootProps()}
      className="flex h-32 w-full cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 text-gray-500 transition hover:border-brand-500 dark:border-gray-700 dark:bg-gray-900"
    >
      <input {...getInputProps()} />
      <Plus className="mb-2 h-6 w-6" />
      <span className="text-sm font-medium">{tImage("addImage")}</span>
    </div>
  );

  return (
    <div className={`space-y-2 ${className}`}>
      {label ? (
        <label className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70">
          {label}
        </label>
      ) : null}

      {images.length === 0 ? (
        renderEmptyState()
      ) : isMultiple ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
          {images.map((image, index) => (
            <div
              key={image.id}
              className="group relative overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700"
            >
              <button type="button" onClick={() => setGalleryIndex(index)} className="block h-32 w-full">
                <img
                  src={image.url}
                  alt={tImage("imageAlt", { index: index + 1 })}
                  className="h-full w-full object-cover"
                />
                <span className="absolute inset-0 bg-black/0 opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100" />
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-xs font-medium text-stone-800 shadow">
                    <Eye className="h-3.5 w-3.5" />
                    {tImage("previewAction")}
                  </span>
                </span>
              </button>
              <div className="absolute right-2 top-2 flex items-center gap-1.5">
                <button
                  type="button"
                  title={tImage("previewAction")}
                  onClick={(event) => {
                    event.stopPropagation();
                    setGalleryIndex(index);
                  }}
                  className="rounded-full bg-white/95 p-2 text-stone-800 shadow transition hover:bg-white"
                >
                  <Eye className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={tUtils("deleteImage")}
                  onClick={(event) => {
                    event.stopPropagation();
                    handleRemoveImage(image);
                  }}
                  className="rounded-full bg-red-500 p-2 text-white transition hover:bg-red-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
          {canAddMore ? renderAddTile() : null}
        </div>
      ) : (
        <div className="group relative overflow-hidden rounded-xl">
          {images.length > 0 ? (
            <button
              type="button"
              onClick={() => setGalleryIndex(0)}
              className="block w-full text-left"
              title={tImage("previewAction")}
            >
              <img
                src={images[0].url}
                alt={tImage("previewAlt")}
                className="h-64 w-full rounded-xl object-cover"
              />
              <span className="pointer-events-none absolute inset-0 bg-black/0 transition group-hover:bg-black/25" />
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-stone-800 shadow">
                  <Eye className="h-3.5 w-3.5" />
                  {tImage("previewAction")}
                </span>
              </span>
            </button>
          ) : null}

          <div className="absolute right-2 top-2 flex items-center gap-2">
            <button
              type="button"
              title={tUtils("deleteImage")}
              onClick={(event) => {
                event.stopPropagation();
                handleRemoveImage(images[0]);
              }}
              className="rounded-full bg-red-500 p-2 text-white transition hover:bg-red-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {isMultiple ? (
        <div className="text-sm text-gray-500">
          {tImage("countLabel", {
            count: Math.min(totalImages, maxImages),
            max: maxImages,
          })}
        </div>
      ) : null}

      <Dialog
        open={Boolean(showGallery)}
        onOpenChange={(open) => {
          if (!open) setGalleryIndex(null);
        }}
      >
        <DialogContent className="w-full max-w-4xl border-none bg-transparent shadow-none">
          {showGallery ? (
            <div className="rounded-2xl bg-white p-4 dark:bg-gray-900">
              <img
                src={images[galleryIndex!].url}
                alt={tImage("previewAlt")}
                className="max-h-[70vh] w-full rounded-xl object-contain"
              />
              {images.length > 1 ? (
                <div className="mt-4 flex items-center justify-between">
                  <Button type="button" variant="outline" onClick={handlePrev} className="flex items-center gap-2">
                    <ChevronLeft className="h-4 w-4" />
                    {tUtils("previous")}
                  </Button>
                  <span className="text-sm text-gray-500">
                    {tImage("galleryPosition", {
                      current: galleryIndex! + 1,
                      total: images.length,
                    })}
                  </span>
                  <Button type="button" variant="outline" onClick={handleNext} className="flex items-center gap-2">
                    {tUtils("next")}
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ImageUpload;
