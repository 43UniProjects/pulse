'use client';

import { useState, useActionState, useEffect, useRef } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import {
  Plus,
  Edit2,
  Trash2,
  Loader2,
  AlertCircle,
  AlertTriangle,
  X,
} from 'lucide-react';
import {
  addFaq,
  updateFaq,
  deleteFaq,
  FaqActionState,
} from '@/app/(users)/admin/faqs/actions';
import { toast } from 'sonner';

type FaqData = {
  _id: string;
  question: string;
  answer: string;
};

function FaqFormDialog({
  editingFaq,
  onClose,
}: {
  editingFaq: FaqData | null;
  onClose: () => void;
}) {
  const action = editingFaq ? updateFaq : addFaq;
  const [state, formAction, isPending] = useActionState<
    FaqActionState,
    FormData
  >(action, {});
  const lastStateRef = useRef(state);

  useEffect(() => {
    if (state === lastStateRef.current) return;
    lastStateRef.current = state;

    if (state.success) {
      toast.success(state.message);
      onClose();
    } else if (state.error) {
      toast.error(state.error);
    }
  }, [state, onClose]);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !isPending && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm" />
        <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 w-full max-w-lg -translate-x-1/2 -translate-y-1/2 bg-card rounded-xl shadow-lg border border-border overflow-hidden focus:outline-none">
          <div className="flex justify-between items-center p-6 border-b border-border">
            <Dialog.Title className="font-semibold text-xl">
              {editingFaq ? 'Edit FAQ' : 'Add New FAQ'}
            </Dialog.Title>
            <Dialog.Close
              onClick={onClose}
              className="text-muted-foreground hover:text-foreground rounded-md p-1"
            >
              <X className="w-5 h-5" />
              <span className="sr-only">Close</span>
            </Dialog.Close>
          </div>

          <form action={formAction} className="p-6 flex flex-col gap-4">
            {editingFaq && (
              <input type="hidden" name="id" value={editingFaq._id} />
            )}

            <div className="space-y-2">
              <label className="text-sm font-medium">Question</label>
              <input
                type="text"
                name="question"
                defaultValue={editingFaq?.question || ''}
                required
                placeholder="e.g. How can I register?"
                className="w-full h-10 px-3 rounded-md border border-border bg-background text-sm focus:ring-2 focus:ring-primary focus:border-primary transition-all"
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Answer</label>
              <textarea
                name="answer"
                defaultValue={editingFaq?.answer || ''}
                required
                rows={4}
                placeholder="e.g. You can register by clicking the Register button..."
                className="w-full p-3 rounded-md border border-border bg-background text-sm focus:ring-2 focus:ring-primary focus:border-primary transition-all resize-none"
              />
            </div>

            {state?.error && (
              <div className="flex items-start gap-2 p-3 text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-md">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <p>{state.error}</p>
              </div>
            )}

            <div className="flex justify-end gap-3 mt-4">
              <button
                type="button"
                onClick={onClose}
                disabled={isPending}
                className="px-4 py-2 text-sm font-medium text-foreground bg-secondary hover:bg-secondary/80 rounded-md transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending}
                className="px-4 py-2 flex items-center justify-center bg-primary text-primary-foreground text-sm font-medium rounded-md hover:bg-red-700 transition-colors disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-2" />
                ) : null}
                {editingFaq ? 'Update FAQ' : 'Save FAQ'}
              </button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DeleteFaqConfirmDialog({
  faq,
  isDeleting,
  onCancel,
  onConfirm,
}: {
  faq: FaqData;
  isDeleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => !open && !isDeleting && onCancel()}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm" />
        <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 bg-card rounded-xl shadow-lg border border-border p-6 space-y-4 focus:outline-none">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-destructive/10 text-destructive shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <Dialog.Title className="font-semibold text-lg text-foreground">
                Delete FAQ
              </Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground mt-1">
                Are you sure you want to delete &ldquo;{faq.question}&rdquo;?
                This action cannot be undone.
              </Dialog.Description>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={isDeleting}
              className="px-4 py-2 text-sm font-medium text-foreground bg-secondary hover:bg-secondary/80 rounded-md transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={isDeleting}
              className="px-4 py-2 inline-flex items-center justify-center bg-destructive text-destructive-foreground text-sm font-medium rounded-md hover:bg-destructive/90 transition-colors disabled:opacity-50"
            >
              {isDeleting && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
              Delete
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default function FaqClient({ initialFaqs }: { initialFaqs: FaqData[] }) {
  const [modalMode, setModalMode] = useState<'closed' | 'add' | 'edit'>(
    'closed',
  );
  const [editingFaq, setEditingFaq] = useState<FaqData | null>(null);
  const [faqToDelete, setFaqToDelete] = useState<FaqData | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const openAddModal = () => {
    setEditingFaq(null);
    setModalMode('add');
  };

  const openEditModal = (faq: FaqData) => {
    setEditingFaq(faq);
    setModalMode('edit');
  };

  const closeFormModal = () => {
    setModalMode('closed');
    setEditingFaq(null);
  };

  const handleConfirmDelete = async () => {
    if (!faqToDelete) return;
    setIsDeleting(true);
    try {
      const result = await deleteFaq(faqToDelete._id);
      if (result.success) {
        toast.success(result.message);
        setFaqToDelete(null);
      } else {
        toast.error(result.error);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <div className="bg-card border border-border rounded-lg overflow-hidden p-6 mb-6">
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-lg font-semibold">Existing FAQs</h2>
          <button
            type="button"
            onClick={openAddModal}
            className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-md hover:bg-red-700 transition-colors text-sm font-medium"
          >
            <Plus className="w-4 h-4" /> Add FAQ
          </button>
        </div>

        {initialFaqs.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground bg-secondary/30 rounded-lg border border-dashed border-border">
            No FAQs found. Add one to get started.
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {initialFaqs.map((faq) => (
              <div
                key={faq._id}
                className="p-4 border border-border rounded-lg bg-background hover:border-primary/30 transition-colors group"
              >
                <div className="flex justify-between items-start gap-4">
                  <div>
                    <h3 className="font-semibold text-foreground mb-2">
                      {faq.question}
                    </h3>
                    <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                      {faq.answer}
                    </p>
                  </div>
                  <div className="flex gap-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={() => openEditModal(faq)}
                      className="p-2 text-muted-foreground hover:text-primary bg-secondary rounded-md transition-colors"
                      title="Edit"
                      aria-label={`Edit FAQ ${faq.question}`}
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setFaqToDelete(faq)}
                      className="p-2 text-muted-foreground hover:text-red-500 bg-secondary rounded-md transition-colors"
                      title="Delete"
                      aria-label={`Delete FAQ ${faq.question}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {modalMode !== 'closed' && (
        <FaqFormDialog
          key={editingFaq?._id ?? 'create'}
          editingFaq={editingFaq}
          onClose={closeFormModal}
        />
      )}

      {faqToDelete && (
        <DeleteFaqConfirmDialog
          faq={faqToDelete}
          isDeleting={isDeleting}
          onCancel={() => setFaqToDelete(null)}
          onConfirm={handleConfirmDelete}
        />
      )}
    </>
  );
}
