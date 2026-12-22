import {Component, Signal, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {FormControl, FormGroup} from '@angular/forms';
import {By} from '@angular/platform-browser';
import {vi} from 'vitest';
import {
  FormConfigDirective,
  FormControlsLogic,
  FormFieldLogicFnSpec,
  formFieldConfig
} from './form-config.directive';
import {FormDirective} from './form.directive';
import {FormService} from '../services/form.service';
import {switchDisable} from '../disableWithContext';
import {mergeDeep} from '../mergeDeep';

@Component({
  standalone: true,
  imports: [FormConfigDirective],
  template: '<div vFormConfig></div>'
})
class TestHostComponent {}

describe('FormConfigDirective', () => {
  let fixture: ComponentFixture<TestHostComponent>;
  let directive: FormConfigDirective<any, any, any>;
  let form: FormGroup<{
    first: FormControl<string>;
    second: FormControl<string>;
    nested?: FormGroup<{derived: FormControl<string>}>;
  }>;

  beforeEach(() => {
    form = new FormGroup({
      first: new FormControl('', {nonNullable: true}),
      second: new FormControl('', {nonNullable: true})
    });

    TestBed.configureTestingModule({
      imports: [TestHostComponent],
      providers: [
        {
          provide: FormService,
          useValue: {
            recalculateMethods: [],
            getFormFieldsConfig: () => ({}),
            getFormFieldsLogic: () => ({}),
            reloadConfigSignals: signal(false),
            reloadLogicSignals: signal(false)
          }
        },
        {
          provide: FormDirective,
          useValue: {
            form$: signal(form).asReadonly(),
            formIndex$: signal<number | undefined>(undefined).asReadonly()
          }
        }
      ]
    });

    fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    directive = fixture.debugElement.query(By.directive(FormConfigDirective)).injector.get(FormConfigDirective);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createDirectiveWithServiceLogic(logic: object): void {
    vi.spyOn(TestBed.inject(FormService), 'getFormFieldsLogic').mockReturnValue(logic as any);
    const host = TestBed.createComponent(TestHostComponent);
    host.detectChanges();
  }

  it('should create an instance', () => {
    expect(directive).toBeTruthy();
  });

  it('initializes default fields without context and passes the attached signal to defaults and overrides', () => {
    const first = vi.fn((_form, _defaults, _index, context?: Signal<unknown>) => ({label: context?.() ?? 'initial'}));
    const nested = vi.fn();
    type Controls = {first: FormControl<string>; nested: FormGroup<{derived: FormControl<string>}>};
    const service = TestBed.inject(FormService<Controls, object, never>);
    vi.spyOn(service, 'getFormFieldsConfig').mockReturnValue({first, nested: {derived: nested}});
    const host = TestBed.createComponent(TestHostComponent);
    const config = host.debugElement.query(By.directive(FormConfigDirective)).injector.get(FormConfigDirective);
    expect(first).toHaveBeenCalledWith(form, {}, undefined, undefined);
    expect(config.controlsConfigChangeValue).toEqual({first: {label: 'initial'}});

    const context = signal('current');
    const override = vi.fn(() => ({enabled: true}));
    config.withComponentContext(context).formControlsConfig = {first: override};
    host.detectChanges();
    expect(first).toHaveBeenLastCalledWith(form, expect.any(Object), undefined, context);
    expect(override).toHaveBeenLastCalledWith(form, {first: {label: 'current'}}, undefined, context);
    expect(config.controlsConfigChangeValue).toEqual({first: {label: 'current', enabled: true}});
    expect(nested).not.toHaveBeenCalled();

    context.set('restored');
    config.formControlsConfig = undefined;
    expect(config.controlsConfigChangeValue).toEqual({first: {label: 'restored'}});
  });

  it('reads the current signal on form changes and accepts a replacement with a falsy value', async () => {
    vi.useFakeTimers();
    const context = signal(1);
    const field = vi.fn((_form, _defaults, _index, current?: Signal<unknown>) => ({value: current?.()}));
    directive.withComponentContext(context).formControlsConfig = {first: field};
    expect(directive.controlsConfigChangeValue).toEqual({first: {value: 1}});

    context.set(2);
    form.controls.first.setValue('changed');
    await vi.advanceTimersByTimeAsync(0);
    expect(directive.controlsConfigChangeValue).toEqual({first: {value: 2}});

    const replacement = signal(false);
    directive.withComponentContext(replacement).recalculateConfig();
    expect(field).toHaveBeenLastCalledWith(form, {}, undefined, replacement);
    expect(directive.controlsConfigChangeValue).toEqual({first: {value: false}});
  });

  it('formFieldConfig maps positional arguments to a single args object', () => {
    const fn = vi.fn(() => ({label: 'x'}));
    const context = signal(1);
    const defaults = {};
    expect(formFieldConfig(fn)(form as any, defaults, 2, context)).toEqual({label: 'x'});
    expect(fn).toHaveBeenCalledWith({form, defaultConfig: defaults, index: 2, componentContext: context});
  });

  it('pauses and resumes config change logic', () => {
    const execution = createPausableLogic('onConfigChange');
    directive.formControlsLogic = execution.logic;

    directive.formControlsConfig = {};
    expect(execution.calls).toEqual({first: 0, second: 1});

    execution.pause.set(false);
    directive.formControlsConfig = {};
    expect(execution.calls).toEqual({first: 1, second: 2});
  });

  it('pauses and resumes value change logic', async () => {
    vi.useFakeTimers();
    const execution = createPausableLogic('onValueChange');
    directive.formControlsLogic = execution.logic;

    form.controls.first.setValue('first change');
    await vi.advanceTimersByTimeAsync(0);
    expect(execution.calls).toEqual({first: 0, second: 1});

    execution.pause.set(false);
    form.controls.first.setValue('second change');
    await vi.advanceTimersByTimeAsync(0);
    expect(execution.calls).toEqual({first: 1, second: 2});
  });

  it('reruns service logic after disabling a subgroup and settles after an idempotent patch', async () => {
    vi.useFakeTimers({loopLimit: 20});
    const derived = new FormControl('', {nonNullable: true});
    const nested = new FormGroup({derived});
    form.addControl('nested', nested, {emitEvent: false});
    const observedStatuses: string[] = [];
    const service = TestBed.inject(FormService);
    vi.spyOn(service, 'getFormFieldsLogic').mockReturnValue({
      first: ({onValueChange}) => onValueChange?.(() => {
        observedStatuses.push(nested.status);
        switchDisable(() => form.controls.first.value === 'lock', 'readOnly', nested);
        derived.patchValue('derived');
      })
    });
    directive.formControlsLogic = service.getFormFieldsLogic();

    form.controls.first.setValue('lock');
    await vi.runAllTimersAsync();

    expect(observedStatuses).toEqual(['VALID', 'DISABLED']);
    expect(nested.status).toBe('DISABLED');
    expect(derived.value).toBe('derived');
  });

  it('runs field value change logic only for the changed field with key, value and previousValue', async () => {
    vi.useFakeTimers();
    const first = vi.fn();
    const second = vi.fn();
    createDirectiveWithServiceLogic({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(first),
      second: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(second)
    });

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledWith(expect.objectContaining({key: 'first', value: 'a', previousValue: ''}));
    expect(second).not.toHaveBeenCalled();

    form.controls.first.setValue('b');
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveBeenLastCalledWith(expect.objectContaining({value: 'b', previousValue: 'a'}));
    expect(second).not.toHaveBeenCalled();
  });

  it('runs each field value change handler once when the hook is registered multiple times', async () => {
    vi.useFakeTimers();
    const a = vi.fn();
    const b = vi.fn();
    createDirectiveWithServiceLogic({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => {
        onFieldValueChange?.(a);
        onFieldValueChange?.(b);
      }
    });

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('uses the replaced logic for field value change after init', async () => {
    vi.useFakeTimers();
    const oldHandler = vi.fn();
    const newHandler = vi.fn();
    const service = TestBed.inject(FormService);
    vi.spyOn(service, 'getFormFieldsLogic').mockReturnValue({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(oldHandler)
    } as any);
    const host = TestBed.createComponent(TestHostComponent);
    host.detectChanges();
    const config = host.debugElement.query(By.directive(FormConfigDirective)).injector.get(FormConfigDirective);
    config.formControlsLogic = {
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(newHandler)
    } as FormControlsLogic<any, any, any>;

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(oldHandler).not.toHaveBeenCalled();
    expect(newHandler).toHaveBeenCalledTimes(1);
  });

  it('keeps base field value change logic only when the parent logic calls it explicitly', async () => {
    vi.useFakeTimers();
    const base = vi.fn();
    const parent = vi.fn();
    const baseLogic = {
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(base),
      second: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(base)
    };
    const merged = mergeDeep(baseLogic, {
      first: (spec: FormFieldLogicFnSpec<any, any, any>) => {
        baseLogic.first(spec);
        spec.onFieldValueChange?.(parent);
      },
      second: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(parent)
    }, {immutable: true});
    createDirectiveWithServiceLogic(merged);

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(base).toHaveBeenCalledTimes(1);
    expect(parent).toHaveBeenCalledTimes(1);

    form.controls.second.setValue('b');
    await vi.advanceTimersByTimeAsync(0);
    expect(base).toHaveBeenCalledTimes(1);
    expect(parent).toHaveBeenCalledTimes(2);
  });

  it('does not run base field value change logic when the parent forwards other hooks only', async () => {
    vi.useFakeTimers();
    const baseFieldValue = vi.fn();
    const baseInit = vi.fn();
    const baseLogic = {
      first: ({onInit, onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => {
        onInit?.(baseInit);
        onFieldValueChange?.(baseFieldValue);
      }
    };
    createDirectiveWithServiceLogic({
      first: ({onInit}: FormFieldLogicFnSpec<any, any, any>) => baseLogic.first({onInit})
    });

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(baseInit).toHaveBeenCalledTimes(1);
    expect(baseFieldValue).not.toHaveBeenCalled();
  });

  it('does not call the handler when only the field status changes', async () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    createDirectiveWithServiceLogic({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(handler)
    });

    form.controls.first.disable();
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it('stops field value change logic after the directive is destroyed', async () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    vi.spyOn(TestBed.inject(FormService), 'getFormFieldsLogic').mockReturnValue({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(handler)
    } as any);
    const host = TestBed.createComponent(TestHostComponent);
    host.detectChanges();
    host.destroy();

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it('ignores fields without logic and logic keys without a matching control', async () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    createDirectiveWithServiceLogic({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(handler),
      missing: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(() => undefined)
    });

    form.controls.second.setValue('b');
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it('does not call the handler when the field is set to an equal value', async () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    createDirectiveWithServiceLogic({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(handler)
    });

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('does not call the handler again when only the status changes after an earlier value change', async () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    createDirectiveWithServiceLogic({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(handler)
    });

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    form.controls.first.disable();
    await vi.advanceTimersByTimeAsync(0);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the replaced logic no longer contains the field', async () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    const service = TestBed.inject(FormService);
    vi.spyOn(service, 'getFormFieldsLogic').mockReturnValue({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(handler)
    } as any);
    const host = TestBed.createComponent(TestHostComponent);
    host.detectChanges();
    const config = host.debugElement.query(By.directive(FormConfigDirective)).injector.get(FormConfigDirective);
    config.formControlsLogic = {
      first: undefined
    } as FormControlsLogic<any, any, any>;

    form.controls.first.setValue('a');
    await expect(vi.advanceTimersByTimeAsync(1)).resolves.not.toThrow();
    expect(handler).not.toHaveBeenCalled();

    const restored = vi.fn();
    config.formControlsLogic = {
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(restored)
    } as FormControlsLogic<any, any, any>;
    form.controls.first.setValue('b');
    await vi.advanceTimersByTimeAsync(1);
    expect(restored).toHaveBeenCalledTimes(1);
  });

  it('passes form, fresh config and component context to the field value change handler', async () => {
    vi.useFakeTimers();
    const handler = vi.fn();
    const label = signal('initial');
    const context = signal('ctx');
    const service = TestBed.inject(FormService);
    vi.spyOn(service, 'getFormFieldsConfig').mockReturnValue({first: () => ({label: label()})} as any);
    vi.spyOn(service, 'getFormFieldsLogic').mockReturnValue({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.(handler)
    } as any);
    const host = TestBed.createComponent(TestHostComponent);
    const config = host.debugElement.query(By.directive(FormConfigDirective)).injector.get(FormConfigDirective);
    config.withComponentContext(context);
    host.detectChanges();

    label.set('changed');
    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);

    expect(handler).toHaveBeenCalledTimes(1);
    const args = handler.mock.calls[0][0];
    expect(args.form).toBe(form);
    expect(args.config).toEqual({first: {label: 'changed'}});
    expect(args.componentContext).toBe(context);
  });

  it('pauses and resumes field value change logic', async () => {
    vi.useFakeTimers();
    const pause = signal(true);
    const execute = vi.fn();
    createDirectiveWithServiceLogic({
      first: ({onFieldValueChange}: FormFieldLogicFnSpec<any, any, any>) => onFieldValueChange?.({
        pauseWhen: ({key, value}) => pause() && key === 'first' && value !== undefined,
        execute
      })
    });

    form.controls.first.setValue('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(execute).not.toHaveBeenCalled();

    pause.set(false);
    form.controls.first.setValue('b');
    await vi.advanceTimersByTimeAsync(0);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('pauses and resumes recalculation logic', () => {
    const execution = createPausableLogic('onLogicRecalculate');

    directive.formControlsLogic = execution.logic;
    expect(execution.calls).toEqual({first: 0, second: 1});

    execution.pause.set(false);
    directive.formControlsLogic = execution.logic;
    expect(execution.calls).toEqual({first: 1, second: 2});
  });
});

type LogicHook = 'onConfigChange' | 'onValueChange' | 'onLogicRecalculate';

function createPausableLogic(hook: LogicHook): {
  logic: FormControlsLogic<any, any, any>;
  calls: {first: number; second: number};
  pause: ReturnType<typeof signal<boolean>>;
} {
  const calls = {first: 0, second: 0};
  const pause = signal(true);
  const logic = {
    first: (spec: FormFieldLogicFnSpec<any, any, any>) => {
      spec[hook]?.({
        pauseWhen: () => pause(),
        execute: () => {
          calls.first++;
        }
      });
    },
    second: (spec: FormFieldLogicFnSpec<any, any, any>) => {
      spec[hook]?.(() => {
        calls.second++;
      });
    }
  } as FormControlsLogic<any, any, any>;

  return {logic, calls, pause};
}
