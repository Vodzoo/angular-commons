import {
  DestroyRef,
  Directive,
  effect,
  inject,
  InjectionToken,
  Input,
  OnDestroy,
  OnInit,
  output,
  signal,
  Signal,
  untracked,
  WritableSignal,
} from '@angular/core';
import {AbstractControl, FormGroup} from "@angular/forms";
import {FormDirective, FormRawValue} from "./form.directive";
import {FormService} from "../services/form.service";
import {BehaviorSubject, debounceTime, distinctUntilChanged, filter, Observable, startWith, tap} from "rxjs";
import {takeUntilDestroyed} from "@angular/core/rxjs-interop";
import {setConfig} from "../formConfig";
import {isEqual} from "../isEqual";
import {MERGE_CONFIG, MergeConfig, mergeDeep} from "../mergeDeep";


export const RECALCULATE_CONFIG: InjectionToken<readonly RecalculateConfig[]> = new InjectionToken<readonly RecalculateConfig[]>('RECALCULATE_CONFIG');

export interface RecalculateConfig {
  registerRecalculate(fn: (service?: FormService<any, any, any>) => void): void;
}

export const DEFAULT_FORM_CONFIGURATION_CONFIG: FormConfigurationConfig = {
  alwaysTrackConfigChange: true,
  equalFn: isEqual,
} as const;

export const FORM_CONFIGURATION_CONFIG: InjectionToken<FormConfigurationConfig> = new InjectionToken<FormConfigurationConfig>('FORM_CONFIGURATION_CONFIG', {
  factory: () => DEFAULT_FORM_CONFIGURATION_CONFIG
});

export interface FormConfigurationConfig {
  alwaysTrackConfigChange?: boolean;
  equalFn: (a: any, b: any) => boolean;
}


@Directive({
  selector: '[vFormConfig]',
  exportAs: 'vFormConfig',
  standalone: true
})
export class FormConfigDirective<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> implements OnInit, OnDestroy {
  /**
   * ------------------------------------
   * Injected services
   * ------------------------------------
   * @private
   */
  private readonly formService: FormService<T, UserConfig, UserTypes> = inject(FormService<T, UserConfig, UserTypes>);
  private readonly formDirective: FormDirective<T, UserConfig, UserTypes> = inject(FormDirective<T, UserConfig, UserTypes>);
  private readonly destroyRef: DestroyRef = inject(DestroyRef);
  private readonly formConfigurationConfig: FormConfigurationConfig = inject(FORM_CONFIGURATION_CONFIG);
  private readonly mergeConfig: MergeConfig = inject(MERGE_CONFIG);

  constructor() {
    this.formService.recalculateMethods.push(this.recalculateConfig);
    inject(RECALCULATE_CONFIG, {optional: true})?.forEach(rc => rc.registerRecalculate(this.recalculateConfig));
  }

  /**
   * Signals
   */
  private readonly _componentContext: WritableSignal<Signal<unknown> | undefined> = signal(undefined);
  private readonly _reloadConfigSignals: WritableSignal<Signal<unknown> | undefined> = signal(undefined);
  private readonly _reloadLogicSignals: WritableSignal<Signal<unknown> | undefined> = signal(undefined);


  /**
   * ------------------------------------
   * Fields
   * ------------------------------------
   */
  private _initFired: boolean = false;
  private _configBeforeInit: boolean = true;
  private _logicBeforeInit: boolean = true;
  private readonly _defaultFormFieldsConfig: FormControlsConfig<T, UserConfig, UserTypes> = this.formService.getFormFieldsConfig();
  private _defaultFormFieldsConfigChange: FormControlsConfigChange<T, UserConfig, UserTypes> = {};
  private readonly _defaultFormFieldLogic: FormControlsLogic<T, UserConfig, UserTypes> = this.formService.getFormFieldsLogic();
  private _formControlsConfig: FormControlsConfig<T, UserConfig, UserTypes> = this._defaultFormFieldsConfig;
  private readonly _formControlsConfigChange$: BehaviorSubject<FormControlsConfigChange<T, UserConfig, UserTypes>> = new BehaviorSubject<FormControlsConfigChange<T, UserConfig, UserTypes>>(this.mapConfigToChange(this._formControlsConfig));
  private readonly _formFieldLogic: BehaviorSubject<FormControlsLogic<T, UserConfig, UserTypes>> = new BehaviorSubject<FormControlsLogic<T, UserConfig, UserTypes>>(this._defaultFormFieldLogic);
  private readonly _controlsConfig$: BehaviorSubject<FormControlsConfig<T, UserConfig, UserTypes>> = new BehaviorSubject<FormControlsConfig<T, UserConfig, UserTypes>>(this._formControlsConfig);
  public readonly controlsConfig: Observable<FormControlsConfig<T, UserConfig, UserTypes>> = this._controlsConfig$.asObservable();
  public readonly controlsConfigChange: Observable<FormControlsConfigChange<T, UserConfig, UserTypes>> = this._formControlsConfigChange$.asObservable();
  public readonly controlsLogic: Observable<FormControlsLogic<T, UserConfig, UserTypes>> = this._formFieldLogic.asObservable();
  public readonly recalculateConfig = (service?: FormService<any, any, any>) => {
    if (service && service !== this.formService) {
      return;
    }
    this.formControlsConfig = this._formControlsConfig;
  }


  /**
   * Effects
   */

  private readonly reloadConfig = effect(() => {
    const serviceReload = this.formService.reloadConfigSignals();
    const componentReload = this._reloadConfigSignals()?.();
    if (serviceReload || componentReload) {
      untracked(() => {
        this.recalculateConfig();
      })
    }
  });

  private readonly reloadLogic = effect(() => {
    const serviceReload = this.formService.reloadLogicSignals();
    const componentReload = this._reloadLogicSignals()?.();
    if (serviceReload || componentReload) {
      untracked(() => {
        this.formControlsLogic = this._formFieldLogic.value;
      })
    }
  });

  private readonly reloadLogicAfterComponentContext = effect(() => {
    if (this._componentContext()?.()) {
      untracked(() => {
        this._defaultFormFieldsConfigChange = this.mapConfigToChange(this._defaultFormFieldsConfig);
        const targetChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._defaultFormFieldsConfig);
        const sourceChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._formControlsConfig);
        const merged: FormControlsConfigChange<T, UserConfig, UserTypes> = mergeDeep(targetChange, sourceChange, this.mergeConfig);
        this.runLogic(this._formFieldLogic.value, 'componentContext', merged);
      })
    }
  });



  /**
   * ------------------------------------
   * Inputs
   * ------------------------------------
   */
  @Input()
  public set formControlsConfig(value: FormControlsConfig<T, UserConfig, UserTypes> | undefined) {
    this._formControlsConfig = !value || Object.keys(value).length === 0 ? this._defaultFormFieldsConfig : value;
    this.setConfig(this._formControlsConfig);
    this._defaultFormFieldsConfigChange = this.mapConfigToChange(this._defaultFormFieldsConfig);
    const targetChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._defaultFormFieldsConfig);
    const sourceChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(value);
    const merged: FormControlsConfigChange<T, UserConfig, UserTypes> = mergeDeep(targetChange, sourceChange, this.mergeConfig);

    if (this._initFired) {
      this.runLogic(this._formFieldLogic.value, 'config', merged);
    }
    this.setConfigChange(merged);

    if (this._initFired) {
      this._configBeforeInit = false;
    }
  }

  /**
   * Inputs
   */
  @Input()
  public set formControlsLogic(value: FormControlsLogic<T, UserConfig, UserTypes> | undefined) {
    this.setLogic(!value || Object.keys(value).length === 0 ? this._defaultFormFieldLogic : mergeDeep(this._defaultFormFieldLogic, value, { ...this.mergeConfig, immutable: true }));
    if (this._initFired) {
      this.runLogic(this._formFieldLogic.value, 'recalculate', this._formControlsConfigChange$.value);
    }

    if (this._initFired) {
      this._logicBeforeInit = false;
    }
  }

  /**
   * Outputs
   */
  public configValue = output<FormControlsConfigChange<T, UserConfig, UserTypes>>();
  public config = output<FormControlsConfig<T, UserConfig, UserTypes>>();
  public logic = output<FormControlsLogic<T, UserConfig, UserTypes>>();



  /**
   * ------------------------------------
   * Getters
   * ------------------------------------
   */
  public get controlsConfigChangeValue(): FormControlsConfigChange<T, UserConfig, UserTypes> {
    return this._formControlsConfigChange$.value;
  }

  public get controlsConfigValue(): FormControlsConfig<T, UserConfig, UserTypes> {
    return this._controlsConfig$.value;
  }




  /**
   * ------------------------------------
   * Lifecycle hooks
   * ------------------------------------
   */
  public ngOnInit(): void {
    this.setConfig(this._formControlsConfig);
    this._defaultFormFieldsConfigChange = this.mapConfigToChange(this._defaultFormFieldsConfig);
    const targetChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._defaultFormFieldsConfig);
    const sourceChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._formControlsConfig);
    const merged: FormControlsConfigChange<T, UserConfig, UserTypes> = mergeDeep(targetChange, sourceChange, this.mergeConfig);
    this.runLogic(this._formFieldLogic.value, 'init', merged);
    if (this._configBeforeInit) {
      this.runLogic(this._formFieldLogic.value, 'config', merged);
    }
    if (this._logicBeforeInit) {
      this.runLogic(this._formFieldLogic.value, 'recalculate', merged);
    }
    this.setConfigChange(merged);

    if (!this.formConfigurationConfig.alwaysTrackConfigChange && Object.keys(this.controlsConfigChangeValue).length === 0) {
      return;
    }

    this.formDirective.form$().root.valueChanges.pipe(
      debounceTime(0),
      distinctUntilChanged((prev, cur) => this.formConfigurationConfig.equalFn(prev, cur)),
      tap(() => {
        this.setConfig(this._formControlsConfig);
        this._defaultFormFieldsConfigChange = this.mapConfigToChange(this._defaultFormFieldsConfig);
        const targetChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._defaultFormFieldsConfig);
        const sourceChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._formControlsConfig);
        const merged: FormControlsConfigChange<T, UserConfig, UserTypes> = mergeDeep(targetChange, sourceChange, this.mergeConfig);
        this.runLogic(this._formFieldLogic.value, 'value', merged);
        this.setConfigChange(merged);
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe();

    this.controlsConfigChange.pipe(
      startWith(this._formControlsConfigChange$.value),
      tap(value => this.configValue.emit(value)),
    ).subscribe();

    this.controlsConfig.pipe(
      startWith(this._controlsConfig$.value),
      tap(value => this.config.emit(value)),
    ).subscribe();

    this.controlsLogic.pipe(
      startWith(this._formFieldLogic.value),
      tap(value => this.logic.emit(value)),
    ).subscribe();

    this._initFired = true;
    this._configBeforeInit = false;
    this._logicBeforeInit = false;
  }

  public ngOnDestroy(): void {
    const methods = this.formService.recalculateMethods.filter(method => method !== this.recalculateConfig);
    this.formService.recalculateMethods.length = 0;
    this.formService.recalculateMethods.push(...methods);

    this._defaultFormFieldsConfigChange = this.mapConfigToChange(this._defaultFormFieldsConfig);
    const targetChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._defaultFormFieldsConfig);
    const sourceChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._formControlsConfig);
    const merged: FormControlsConfigChange<T, UserConfig, UserTypes> = mergeDeep(targetChange, sourceChange, this.mergeConfig);
    this.runLogic(this._formFieldLogic.value, 'destroy', merged);
  }




  /**
   * ------------------------------------
   * Other methods
   * ------------------------------------
   */
  public withComponentContext(signal: Signal<unknown>): this {
    this._componentContext.set(signal);
    return this;
  }

  public withReloadConfigSignals(signal: Signal<unknown>): this {
    this._reloadConfigSignals.set(signal);
    return this;
  }

  public withReloadLogicSignals(signal: Signal<unknown>): this {
    this._reloadLogicSignals.set(signal);
    return this;
  }

  private mapConfigToChange(value: FormControlsConfig<T, UserConfig, UserTypes> | undefined): FormControlsConfigChange<T, UserConfig, UserTypes> {
    const mergedConfig: FormControlsConfig<T, UserConfig, UserTypes> = value !== this._defaultFormFieldsConfig ? {...this._defaultFormFieldsConfig, ...value} : value;
    const change: FormControlsConfigChange<T, UserConfig, UserTypes> = {};
    Object.keys(mergedConfig).forEach((key: string) => {
      if ((typeof (mergedConfig as any)[key]) === 'function') {
        (change as any)[key] = ((mergedConfig as any)[key] as FormFieldConfigFunc<T, any, any>)(
          this.formDirective.form$(), this._defaultFormFieldsConfigChange, this.formDirective.formIndex$(), this._componentContext()
        );
      }
    })
    return change;
  }

  private runLogic(logic: FormControlsLogic<T, UserConfig, UserTypes>, phase: LogicPhase, config: FormControlsConfigChange<T, UserConfig, UserTypes>): void {
    for (const key of Object.keys(logic)) {
      const fieldLogic: FormFieldLogicFn<T, UserConfig, UserTypes> = (logic as any)[key];
      if (typeof fieldLogic !== 'function') {
        continue;
      }
      switch (phase) {
        case 'init':
          this.initLogic(fieldLogic, config, key)
          break;
        case 'destroy':
          this.destroyLogic(fieldLogic, config)
          break;
        case 'config':
          this.configChange(fieldLogic, config);
          break;
        case 'value':
          this.valueChange(fieldLogic, config);
          break;
        case 'recalculate':
          this.recalculateLogic(fieldLogic, config);
          break;
        case 'componentContext':
          this.componentContextChange(fieldLogic, config);
          break;
        default:
          break;
      }
    }
  }

  private initLogic(fieldLogic: FormFieldLogicFn<T, UserConfig, UserTypes>, config: FormControlsConfigChange<T, UserConfig, UserTypes>, key: string): void {
    fieldLogic({
      onInit: (handler) => this.executeLogic(handler, config)
    });
    this.watchFieldValue(key);
  }

  private watchFieldValue(key: string): void {
    const field: AbstractControl | null = this.formDirective.form$().get(key);
    if (!field) {
      return;
    }
    let previousValue: unknown = field.value;
    field.valueChanges.pipe(
      debounceTime(0),
      filter(() => !this.formConfigurationConfig.equalFn(previousValue, field.value)),
      tap(() => {
        const value: unknown = field.value;
        const changedFrom: unknown = previousValue;
        previousValue = value;
        // logic is resolved on every event so a replaced logic is used; fieldLogic must only register hooks
        const fieldLogic: FormFieldLogicFn<T, UserConfig, UserTypes> | undefined = (this._formFieldLogic.value as any)[key];
        if (typeof fieldLogic !== 'function') {
          return;
        }
        const args: FormFieldValueChangeLogicFnArgs<T, UserConfig, UserTypes> = {
          ...this.buildArgs(this.computeMergedConfig()),
          key: key as keyof T,
          value,
          previousValue: changedFrom,
        };
        fieldLogic({onFieldValueChange: (handler) => this.runHandler(handler, args)});
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe();
  }

  private destroyLogic(fieldLogic: FormFieldLogicFn<T, UserConfig, UserTypes>, config: FormControlsConfigChange<T, UserConfig, UserTypes>): void {
    fieldLogic({
      onDestroy: (handler) => this.executeLogic(handler, config)
    });
  }

  private configChange(fieldLogic: FormFieldLogicFn<T, UserConfig, UserTypes>, config: FormControlsConfigChange<T, UserConfig, UserTypes>): void {
    fieldLogic({
      onConfigChange: (handler) => this.executeLogic(handler, config)
    });
  }

  private valueChange(fieldLogic: FormFieldLogicFn<T, UserConfig, UserTypes>, config: FormControlsConfigChange<T, UserConfig, UserTypes>): void {
    fieldLogic({
      onValueChange: (handler) => this.executeLogic(handler, config)
    });
  }

  private recalculateLogic(fieldLogic: FormFieldLogicFn<T, UserConfig, UserTypes>, config: FormControlsConfigChange<T, UserConfig, UserTypes>): void {
    fieldLogic({
      onLogicRecalculate: (handler) => this.executeLogic(handler, config)
    });
  }

  private componentContextChange(fieldLogic: FormFieldLogicFn<T, UserConfig, UserTypes>, config: FormControlsConfigChange<T, UserConfig, UserTypes>): void {
    fieldLogic({
      onComponentContextChange: (handler) => this.executeLogic(handler, config)
    });
  }

  private executeLogic(handler: FormFieldLogicHandler<T, UserConfig, UserTypes>, config: FormControlsConfigChange<T, UserConfig, UserTypes>): void {
    this.runHandler(handler, this.buildArgs(config));
  }

  private buildArgs(config: FormControlsConfigChange<T, UserConfig, UserTypes>): FormFieldLogicFnArgs<T, UserConfig, UserTypes> {
    return {
      form: this.formDirective.form$(),
      config,
      index: this.formDirective.formIndex$(),
      componentContext: this._componentContext(),
    };
  }

  private computeMergedConfig(): FormControlsConfigChange<T, UserConfig, UserTypes> {
    this._defaultFormFieldsConfigChange = this.mapConfigToChange(this._defaultFormFieldsConfig);
    const targetChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._defaultFormFieldsConfig);
    const sourceChange: FormControlsConfigChange<T, UserConfig, UserTypes> = this.mapConfigToChange(this._formControlsConfig);
    return mergeDeep(targetChange, sourceChange, this.mergeConfig);
  }

  private runHandler<A>(handler: ((args: A) => void) | { pauseWhen: (args: A) => boolean; execute: (args: A) => void }, args: A): void {
    if (typeof handler === 'function') {
      handler(args);
      return;
    }
    if (!handler.pauseWhen(args)) {
      handler.execute(args);
    }
  }

  private setConfigChange(value: FormControlsConfigChange<T, UserConfig, UserTypes>): void {
    this._formControlsConfigChange$.next(value);
  }

  private setLogic(value: FormControlsLogic<T, UserConfig, UserTypes>): void {
    this._formFieldLogic.next(value);
  }

  private setConfig(value: FormControlsConfig<T, UserConfig, UserTypes>): void {
    const config: any = value;
    const newConfig: any = {};
    Object.keys(config).forEach(key => {
      newConfig[key] = typeof config[key] === 'function' ? config[key] : { ...config[key] };
    });
    setConfig(this.formDirective.form$(), newConfig);
    this._controlsConfig$.next(newConfig);
  }
}




/**
 * ------------------------------------
 * Types
 * ------------------------------------
 */
export type FormControlsConfig<T, UserConfig, UserTypes> = RecursivePartialFormFieldConfig<FormRawValue<T>, UserConfig, UserTypes>;
type AllowedTypes<UserTypes> = boolean | string | number | undefined | null | UserTypes;
type RecursivePartialFormFieldConfig<T, UserConfig, UserTypes> = {
  [P in keyof T]?:
  T[P] extends Array<infer U> ? ValueFormFieldConfigArray<U, UserConfig, UserTypes> : ValueFormFieldConfig<T[P], UserConfig, UserTypes>;
};

type ValueFormFieldConfig<T, UserConfig, UserTypes> = T extends AllowedTypes<UserTypes> ? FormFieldConfigFunc<any, UserConfig, UserTypes> : RecursivePartialFormFieldConfig<T, UserConfig, UserTypes>;
type ValueFormFieldConfigArray<T, UserConfig, UserTypes> = T extends AllowedTypes<UserTypes> ? FormFieldConfigFunc<any, UserConfig, UserTypes> : RecursivePartialFormFieldConfig<T, UserConfig, UserTypes>;
/**
 * Positional config function as stored in config and returned by {@link formFieldConfig}. Not deprecated.
 */
export type FormFieldConfigFunc<T extends { [K in keyof T]: AbstractControl<any, any>; }, UserConfig, UserTypes> = (control: FormGroup<T>, defaultConfig: FormControlsConfigChange<T, UserConfig, UserTypes>, index?: number, componentContext?: Signal<unknown>) => UserConfig;

/**
 * @deprecated Writing positional-parameter functions by hand grows with every new argument. Wrap a function
 * taking a single {@link FormFieldConfigFnArgs} object with {@link formFieldConfig} instead.
 */
export type FormFieldConfigFn<T extends { [K in keyof T]: AbstractControl<any, any>; }, UserConfig, UserTypes> = FormFieldConfigFunc<T, UserConfig, UserTypes>;

export interface FormFieldConfigFnArgs<T extends { [K in keyof T]: AbstractControl<any, any>; }, UserConfig, UserTypes> {
  form: FormGroup<T>;
  defaultConfig: FormControlsConfigChange<T, UserConfig, UserTypes>;
  index?: number;
  componentContext?: Signal<unknown>;
}
export type FormFieldConfigArgsFn<T extends { [K in keyof T]: AbstractControl<any, any>; }, UserConfig, UserTypes> = (args: FormFieldConfigFnArgs<T, UserConfig, UserTypes>) => UserConfig;

/**
 * Adapts a config function taking a single args object to the positional FormFieldConfigFunc.
 * New parameters only extend FormFieldConfigFnArgs, so callers never need to change their signature.
 *
 * Example:
 * ```ts
 * city: formFieldConfig(({form, defaultConfig, index, componentContext}) => ({label: 'City'}))
 * ```
 */
export function formFieldConfig<T extends { [K in keyof T]: AbstractControl<any, any>; }, UserConfig, UserTypes>(
  fn: FormFieldConfigArgsFn<T, UserConfig, UserTypes>
): FormFieldConfigFunc<T, UserConfig, UserTypes> {
  return (form, defaultConfig, index, componentContext) => fn({form, defaultConfig, index, componentContext});
}

export type FormControlsConfigChange<T, UserConfig, UserTypes> = RecursivePartialFormFieldConfigChange<FormRawValue<T>, UserConfig, UserTypes>;
type RecursivePartialFormFieldConfigChange<T, UserConfig, UserTypes> = {
  [P in keyof T]?:
  T[P] extends Array<infer U> ? ValueFormFieldConfigChange<U, UserConfig, UserTypes> : ValueFormFieldConfigChange<T[P], UserConfig, UserTypes>;
};
type ValueFormFieldConfigChange<T, UserConfig, UserTypes> = T extends AllowedTypes<UserTypes> ? UserConfig : RecursivePartialFormFieldConfigChange<T, UserConfig, UserTypes>;


export type FormControlsLogic<T, UserConfig, UserTypes> = RecursivePartialFormControlsLogic<FormRawValue<T>, UserConfig, UserTypes>;
type RecursivePartialFormControlsLogic<T, UserConfig, UserTypes> = {
  [P in keyof T]?:
  T[P] extends Array<infer U> ? ValueFormFieldLogic<U, UserConfig, UserTypes> : ValueFormFieldLogic<T[P], UserConfig, UserTypes>;
};
type ValueFormFieldLogic<T, UserConfig, UserTypes> = T extends AllowedTypes<UserTypes> ? FormFieldLogicFn<any, UserConfig, UserTypes> : RecursivePartialFormControlsLogic<T, UserConfig, UserTypes>;
export type FormFieldLogicFn<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> = (spec: FormFieldLogicFnSpec<T, UserConfig, UserTypes>) => void;
export interface FormFieldLogicFnSpec<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> {
  /** Runs once when the form logic is initialized. */
  onInit?: (handler: FormFieldLogicHandler<T, UserConfig, UserTypes>) => any,
  /** Runs when the form logic is destroyed. */
  onDestroy?: (handler: FormFieldLogicHandler<T, UserConfig, UserTypes>) => any,
  /** Runs when the controls config (`formControlsConfig`) changes. */
  onConfigChange?: (handler: FormFieldLogicHandler<T, UserConfig, UserTypes>) => any,
  /**
   * Form-level hook: runs when the value of the whole (root) form changes, not only of the field it is registered on.
   * Debounced (`debounceTime(0)`) and deduplicated by `equalFn` against the previous emitted form value, so it runs once
   * per macrotask after all synchronous changes settled. It runs for every field logic in one pass, so a handler
   * must be idempotent and should not assume which field changed. Use it for logic derived from the current state
   * of the form (e.g. `switchDisable` based on values of several fields).
   * Handler receives `{form, config, index, componentContext}`.
   *
   * Compare with {@link onFieldValueChange}.
   */
  onValueChange?: (handler: FormFieldLogicHandler<T, UserConfig, UserTypes>) => any,
  /**
   * Field-level hook: runs only when the value of the control it is registered on (its key) changes.
   * Debounced (`debounceTime(0)`) and skipped when `equalFn(previousValue, value)` says the value did not change.
   * Handler additionally receives `{key, value, previousValue}`. Changes of other fields do not trigger it.
   * Registered only after init and resolved on every event, so `fieldLogic` must only register hooks (no side effects).
   *
   * Differences from {@link onValueChange}: it is scoped to one field and knows the previous value. It is a separate
   * subscription, so it fires in a different order than `onValueChange`; logic that disables/enables controls may
   * therefore interleave differently with `switchDisable` calls made in other hooks.
   */
  onFieldValueChange?: (handler: FormFieldValueChangeLogicHandler<T, UserConfig, UserTypes>) => any,
  /** Runs when `formControlsLogic` is replaced after init, and when config changes before the logic was initialized. */
  onLogicRecalculate?: (handler: FormFieldLogicHandler<T, UserConfig, UserTypes>) => any,
  /** Runs when the component context changes. */
  onComponentContextChange?: (handler: FormFieldLogicHandler<T, UserConfig, UserTypes>) => any,
}
export interface FormFieldLogicFnArgs<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> {
  form: FormGroup<T>;
  config: FormControlsConfigChange<T, UserConfig, UserTypes>;
  index?: number;
  componentContext: Signal<unknown> | undefined;
}
export type FormFieldLogicFnSpecArgsFn<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> = (args: FormFieldLogicFnArgs<T, UserConfig, UserTypes>) => void;
export type FormFieldLogicPauseWhenFn<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> = (args: FormFieldLogicFnArgs<T, UserConfig, UserTypes>) => boolean;
export interface FormFieldLogicExecution<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> {
  pauseWhen: FormFieldLogicPauseWhenFn<T, UserConfig, UserTypes>;
  execute: FormFieldLogicFnSpecArgsFn<T, UserConfig, UserTypes>;
}
export type FormFieldLogicHandler<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> = FormFieldLogicFnSpecArgsFn<T, UserConfig, UserTypes> | FormFieldLogicExecution<T, UserConfig, UserTypes>;
export interface FormFieldValueChangeLogicFnArgs<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes, V = any> extends FormFieldLogicFnArgs<T, UserConfig, UserTypes> {
  key: keyof T;
  value: V;
  previousValue: V;
}
export type FormFieldValueChangeLogicFnSpecArgsFn<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> = (args: FormFieldValueChangeLogicFnArgs<T, UserConfig, UserTypes>) => void;
export interface FormFieldValueChangeLogicExecution<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> {
  pauseWhen: (args: FormFieldValueChangeLogicFnArgs<T, UserConfig, UserTypes>) => boolean;
  execute: FormFieldValueChangeLogicFnSpecArgsFn<T, UserConfig, UserTypes>;
}
export type FormFieldValueChangeLogicHandler<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> = FormFieldValueChangeLogicFnSpecArgsFn<T, UserConfig, UserTypes> | FormFieldValueChangeLogicExecution<T, UserConfig, UserTypes>;
export type LogicPhase = 'init' | 'config' | 'value' | 'recalculate' | 'destroy' | 'componentContext';
