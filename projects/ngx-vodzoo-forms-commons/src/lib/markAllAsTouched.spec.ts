import {FormArray, FormControl, FormGroup, Validators} from '@angular/forms';
import {describe, expect, it, vi} from 'vitest';
import {markAllAsTouched} from './markAllAsTouched';

describe('markAllAsTouched', () => {
  it('marks a single control as touched', () => {
    const control = new FormControl('');

    markAllAsTouched(control);

    expect(control.touched).toBe(true);
  });

  it('marks nested groups, arrays and controls as touched', () => {
    const name = new FormControl('');
    const city = new FormControl('');
    const tag = new FormControl('');
    const address = new FormGroup({city});
    const tags = new FormArray([tag]);
    const form = new FormGroup({name, address, tags});

    markAllAsTouched(form);

    expect(form.touched).toBe(true);
    expect(address.touched).toBe(true);
    expect(tags.touched).toBe(true);
    expect(name.touched).toBe(true);
    expect(city.touched).toBe(true);
    expect(tag.touched).toBe(true);
  });

  it('marks an empty group and an empty array as touched', () => {
    const group = new FormGroup({});
    const array = new FormArray([]);

    markAllAsTouched(group);
    markAllAsTouched(array);

    expect(group.touched).toBe(true);
    expect(array.touched).toBe(true);
  });

  it('runs updateValueAndValidity on untouched controls', () => {
    const control = new FormControl('', Validators.required);
    const spy = vi.spyOn(control, 'updateValueAndValidity');

    markAllAsTouched(control);

    expect(spy).toHaveBeenCalledWith({onlySelf: true});
  });

  it('does not revalidate already touched controls', () => {
    const control = new FormControl('');
    control.markAsTouched();
    const spy = vi.spyOn(control, 'updateValueAndValidity');

    markAllAsTouched(control);

    expect(spy).not.toHaveBeenCalled();
  });

  it('does not change values or dirty state', () => {
    const control = new FormControl('abc');
    const form = new FormGroup({control});

    markAllAsTouched(form);

    expect(form.value).toEqual({control: 'abc'});
    expect(form.pristine).toBe(true);
  });
});
