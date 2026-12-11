import i18n from '@/i18n';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/**
 * Native constraint validation speaks the browser's language, not the app's, so an Arabic
 * interface showed "Please fill out this field." on an empty required field. The `invalid`
 * event fires before the bubble is drawn, which is the only place a page can replace that
 * text. Messages live in the validation namespace; anything the catalogue does not cover
 * keeps the browser's own wording.
 */
const messageFor = (field: Field): string => {
  const { validity } = field;
  if (validity.valueMissing) return i18n.t('validation:required');
  if (validity.typeMismatch && field instanceof HTMLInputElement && field.type === 'email') {
    return i18n.t('validation:email');
  }
  if (validity.tooShort && field instanceof HTMLInputElement) {
    return i18n.t('validation:minLength', { min: field.minLength });
  }
  return field.validationMessage;
};

export function installLocalizedValidation(): void {
  document.addEventListener(
    'invalid',
    (event) => {
      const field = event.target as Field | null;
      if (!field || !('validity' in field) || !field.validity) return;
      if (field.validity.customError) return;
      field.setCustomValidity(messageFor(field));
    },
    true
  );

  // A stale custom message would keep a corrected field invalid forever.
  const clear = (event: Event): void => {
    const field = event.target as Field | null;
    if (field && 'setCustomValidity' in field) field.setCustomValidity('');
  };
  document.addEventListener('input', clear, true);
  document.addEventListener('change', clear, true);
}
