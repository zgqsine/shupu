export function commonValue<T>(values: T[]) {
  return values.every(value => value === values[0]) ? values[0] : undefined;
}
export function displaySelect(control: HTMLSelectElement, values: (string | number)[], fallback = '') {
  const mixed = values.length > 1 && commonValue(values) === undefined;
  let marker = [...control.options].find(option => option.value === 'mixed');
  if (mixed && !marker) {
    marker = new Option('混合', 'mixed');
    marker.disabled = true;
    control.add(marker, 0);
  }
  if (marker) marker.hidden = !mixed;
  control.value = mixed ? 'mixed' : String(values[0] ?? fallback);
}
export function displayField(control: HTMLInputElement, values: (string | number)[], placeholder = '') {
  const value = commonValue(values);
  control.value = String(value ?? '');
  control.placeholder = value === undefined && values.length > 1 ? '混合' : placeholder;
}
export function displayCheck(control: HTMLInputElement, values: boolean[]) {
  const value = commonValue(values);
  control.checked = value ?? false;
  control.indeterminate = values.length > 1 && value === undefined;
}
