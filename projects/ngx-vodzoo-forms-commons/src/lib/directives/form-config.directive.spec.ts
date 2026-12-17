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
