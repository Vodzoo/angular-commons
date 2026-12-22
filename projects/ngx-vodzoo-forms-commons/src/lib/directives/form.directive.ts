import {
  ChangeDetectorRef,
  computed,
  DestroyRef,
  Directive,
  effect,
  EffectRef,
  ElementRef,
  HostBinding,
  inject,
  InjectionToken,
  input,
  Input,
  InputSignal,
  OnInit,
  output,
  OutputEmitterRef,
  Provider,
  Signal,
  signal,
  Type,
  untracked,
  WritableSignal
} from '@angular/core';
import {
  AbstractControl,
  FormArray,
  FormControl,
  FormControlStatus,
  FormGroup,
  ValidatorFn
} from "@angular/forms";
import {FormService, getFormComponentId, StorageSaveOn, ValidatorFunctions} from "../services/form.service";
import {
  BehaviorSubject,
  debounceTime,
  filter,
  map,
  merge,
  Observable,
  pairwise,
  startWith,
  Subscription,
  take,
  tap
} from "rxjs";
import {takeUntilDestroyed} from "@angular/core/rxjs-interop";
import {
  getLabel,
  getName,
  isDataChangedByUi,
  markAsResetChange,
  markAsUiChange,
  resetResetChange,
  resetUiChange
} from "./form-field.directive";
import {FormEventService} from "../services/form-event.service";
import {FormEvent} from "./form-events.directive";
import { markAllAsTouched } from "../markAllAsTouched";
import { setRootFormInitialValue, setRootFormValueChanges } from "../formValues";
import {setRootBeforeUserChange} from "../formModified";
import {isEqual} from "../isEqual";


export const DEFAULT_FORM_CONFIG: FormConfig = {
  saveDataWithService: true,
  clearFormWithInitialData: true,
  dataChangedFn: (a, b) => !isEqual(a, b),
  saveInStorage: undefined // let service decide
} as const;

export const FORM_CONFIG: InjectionToken<FormConfig> = new InjectionToken<FormConfig>('FORM_CONFIG', {
  factory: () => DEFAULT_FORM_CONFIG
});

export interface FormConfig {
  saveDataWithService?: boolean;
  saveInStorage?: boolean;
  clearFormWithInitialData?: boolean;
  dataChangedFn: (a: any, b: any) => boolean;
}

@Directive({
  selector: '[vForm]',
  exportAs: 'vForm',
  standalone: true
})
export class FormDirective<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> implements OnInit {
  /**
   * ------------------------------------
   * Injected services
   * ------------------------------------
   * @private
   */
  private readonly cdr: ChangeDetectorRef = inject(ChangeDetectorRef);
  private readonly formService: FormService<T, UserConfig, UserTypes> = inject(FormService<T, UserConfig, UserTypes>);
  private readonly formEventService: FormEventService = inject(FormEventService);
  private readonly elementRef: ElementRef = inject(ElementRef);
  private readonly destroyRef: DestroyRef = inject(DestroyRef);
  private readonly formConfig: FormConfig = inject(FORM_CONFIG);




  /**
   * ------------------------------------
   * Fields
   * ------------------------------------
   */
  private readonly _initialData$: WritableSignal<FormValue<T, UserTypes> | undefined> = signal(undefined);
  public readonly initialData$: Signal<FormValue<T, UserTypes> | undefined> = this._initialData$.asReadonly();
  private readonly _formIndex$: WritableSignal<number | undefined> = signal(undefined);
  public readonly formIndex$: Signal<number | undefined> = this._formIndex$.asReadonly();
  private readonly _form$: WritableSignal<FormGroup<T>> = signal(this.formService.getFormGroup());
  public readonly form$: Signal<FormGroup<T>> = this._form$.asReadonly();
  private readonly _elementLocalName$: Signal<string> = signal(this.elementRef.nativeElement.localName).asReadonly();
  public readonly componentId$: Signal<string> = computed(() =>
    getFormComponentId(this._elementLocalName$(), this.formIndex$())
  );
  private readonly _invalidFields$: WritableSignal<string[]> = signal([]);
  /**
   * @deprecated use invalidControls$ instead
   */
  public readonly invalidFields$: Signal<string[]> = this._invalidFields$.asReadonly();
  private readonly _invalidControls$: WritableSignal<{control: FormControl; label: string}[]> = signal([]);
  public readonly invalidControls$: Signal<{control: FormControl; label: string}[]> = this._invalidControls$.asReadonly();
  private readonly _statusChanges$: WritableSignal<FormControlStatus | undefined> = signal(undefined);
  public readonly statusChanges$: Signal<FormControlStatus | undefined> = this._statusChanges$.asReadonly();
  private readonly _valueChanges$: WritableSignal<FormValue<T, UserTypes> | undefined> = signal(undefined);
  public readonly valueChanges$: Signal<FormValue<T, UserTypes> | undefined> = this._valueChanges$.asReadonly();
  private rootForm: boolean = true;
  private readonly initialClasses: string[] = ['form', this._elementLocalName$()];
  private readonly _formReady$: BehaviorSubject<FormGroup<T> | null> = new BehaviorSubject<FormGroup<T> | null>(null);
  public readonly formReady: Observable<FormGroup<T>> = this._formReady$.asObservable().pipe(filter(Boolean), take(1));
  private readonly _errorsShown: WritableSignal<number | undefined> = signal(undefined);
  public readonly errorsShown$: Signal<number | undefined> = this._errorsShown.asReadonly();




  /**
   * ------------------------------------
   * Inputs
   * ------------------------------------
   */
  @Input() public initialDisabledState?: FormDisabledState<T, UserTypes>; // root form only, works on init only
  @Input() public initialValidators?: FormValidators<T, UserTypes>; // root form only, works on init only
  @Input() public saveDataWithService?: boolean = this.formConfig.saveDataWithService; // root form only
  @Input() public saveInStorage?: boolean = this.formConfig.saveInStorage; // root form only
  @Input() public clearForm?: Observable<{ value?: FormValue<T, UserTypes>, options?: { onlySelf?: boolean; emitEvent?: boolean; } } | undefined>; // works on init only
  @Input() public clearFormWithInitialData?: boolean = this.formConfig.clearFormWithInitialData; // initial data or form group data
  @Input() public set initialData(value: FormValue<T, UserTypes> | undefined) {
    if (this._initialData$() || !value) {
      return;
    }
    this._initialData$.set(this.formService.getFormGroup(value).getRawValue());
  };
  @Input() public set form(value: FormGroup<T>) {
    this.rootForm = false;
    this._form$.set(value);
  }
  @Input() public set patchForm(value: FormValue<T, UserTypes> | undefined | null) {
    if (this.rootForm && value !== null && value !== undefined) {
      this.form$().patchValue(value as any);
    }
  }
  @Input() public set formIndex(value: number | undefined) {
    this._formIndex$.set(value);
    this.classes = [...this.initialClasses];
    const index = this.formIndex$();
    if (index || index === 0) {
      this.classes.push(`form-index-${index}`);
    }
  }

  public showErrors: InputSignal<ShowErrors<T> | undefined> = input(); // mark all form controls as touched
  public storageSaveOn: InputSignal<StorageSaveOn[] | undefined> = input(); // overrides service storageSaveOn
  public parserFn: InputSignal<((text: string) => any) | undefined> = input(); // overrides service parserFn


  /**
   * ------------------------------------
   * Outputs
   * ------------------------------------
   */
  public id: OutputEmitterRef<string> = output(); // root form only
  public formCreated: OutputEmitterRef<FormGroup<T>> = output(); // root form only
  public valueChanged: OutputEmitterRef<ValueChanges<T, UserTypes>> = output(); // root form only
  public statusChanged: OutputEmitterRef<StatusChanges> = output(); // root form only
  /**
   * @deprecated use invalidControls instead
   */
  public invalidFields: OutputEmitterRef<string[]> = output();
  public invalidControls: OutputEmitterRef<{control: FormControl; controlName: string; label: string;}[]> = output();
  public eventEmitted: OutputEmitterRef<FormEvent<any, string, any>> = output(); // root form only




  /**
   * ------------------------------------
   * Host Bindings
   * ------------------------------------
   * @private
   */
  @HostBinding('class') private classes: string[] = [];




  /**
   * ------------------------------------
   * Getters
   * ------------------------------------
   */
  public get componentId(): string {
    return this.componentId$();
  }


  public get form(): FormGroup<T> {
    return this.form$();
  }


  public get formIndex(): number | undefined {
    return this.formIndex$();
  }


  public get initialData(): FormValue<T, UserTypes> | undefined {
    return this.initialData$();
  };


  /**
   * Effects
   */
  public handleShowErrors: EffectRef = effect((onCleanup) => {
    const showErrors = this.showErrors();
    if (!showErrors) {
      return;
    }
    for (const signalToCheck of showErrors.checkOn ?? []) {
      signalToCheck();
    }
    const conditionFn: ShowErrorsConditionFn<T> | undefined = showErrors.withCondition;
    const value: boolean | ShowErrorsWithCustomAbstractControls | undefined = showErrors.withValue;
    if (conditionFn) {
      const markAsTouched: Subscription = merge(this.form$().valueChanges, this.form$().statusChanges.pipe(startWith(this.form$().status)))
        .pipe(
          debounceTime(0),
          map(() => conditionFn({form: this.form$(), formIndex: this.formIndex$()})),
          filter((conditionValue) => {
            if (typeof conditionValue === 'boolean') {
              return conditionValue;
            }
            return conditionValue.show;
          }),
          tap((conditionValue) => {
            if (typeof conditionValue === 'boolean') {
              markAllAsTouched(this.form$());
            } else {
              conditionValue.applyTo.forEach(markAllAsTouched);
            }
            this.updateErrorsShown();
          }),
        ).subscribe();
      onCleanup(() => {
        markAsTouched.unsubscribe();
      });
    }

    if (value === true) {
      markAllAsTouched(this.form$());
      this.updateErrorsShown();
    }
    if (value === undefined || value === false) {
      return;
    }

    const objectValue = value as ShowErrorsWithCustomAbstractControls;
    if (objectValue.show) {
      objectValue.applyTo.forEach(markAllAsTouched);
      this.updateErrorsShown();
    }
  });


  /**
   * ------------------------------------
   * Lifecycle hooks
   * ------------------------------------
   */
  public ngOnInit(): void {
    this.initForm();
    this.initClasses();
    this.initClearForm();
    this.initServiceComponentId();

    this.handleStatusChanges().subscribe();
    this.handleInvalidFieldsChanges().subscribe();
    this.handleValueChanges().subscribe();
    this.handlePatchFormValueChanges().subscribe();
    this._formReady$.next(this.form$())

    if (this.rootForm) {
      this.sendFormCreated();
      this.sendComponentId();
      this.sendStatusChanged({current: this.form$().status, previous: this.form$().status});
      this.handleEvents().subscribe();
    }
  }




  /**
   * ------------------------------------
   * Other methods
   * ------------------------------------
   */
  private updateErrorsShown(): void {
    untracked(() => this._errorsShown.update(value => (value ?? 0) + 1));
  }

  public getFormValues(): FormValues<T, UserTypes> {
    return {value: this.form$().value, rawValue: this.form$().getRawValue() as FormRawValue<T>};
  }


  public addValidators(control: AbstractControl, validators: ValidatorFn | ValidatorFn[], opts?: {
    onlySelf?: boolean;
    emitEvent?: boolean;
  }): void {
    control.addValidators(validators);
    control.updateValueAndValidity(opts);
  }


  private sendFormCreated(): void {
    this.formCreated.emit(this.form$());
  }


  private sendStatusChanged(value: StatusChanges): void {
    this.statusChanged.emit(value);
  }


  private sendComponentId() {
    this.id.emit(this.componentId$());
  }


  private handleValueChanges(): Observable<ValueChanges<T, UserTypes>> {
    let uiChange: boolean = false;
    let dataChanged: boolean = false;
    let rawDataChanged: boolean = false;
    let firstUiChange: boolean = true;
    const storageSaveOn: StorageSaveOn[] = [];
    return this.form$().valueChanges
      .pipe(
        startWith(this.form$().value),
        tap(() => this.cdr.markForCheck()),
        tap(value => this._valueChanges$.set(value)),
        filter(() => this.rootForm),
        map<FormValue<T, UserTypes>, FormValues<T, UserTypes>>(value => ({value, rawValue: this.form$().getRawValue() as FormRawValue<T>})),
        pairwise(),
        tap((value) => {
          storageSaveOn.length = 0;
          uiChange = isDataChangedByUi(this.form$());
          dataChanged = this.formConfig.dataChangedFn(value[0].value, value[1].value);
          rawDataChanged = this.formConfig.dataChangedFn(value[0].rawValue, value[1].rawValue);
          storageSaveOn.push(uiChange ? 'userChange' : 'nonUserChange');
          if (dataChanged) {
            storageSaveOn.push('dataChange');
          }
          if (rawDataChanged) {
            storageSaveOn.push('rawDataChange');
          }
          resetUiChange(this.form$());
        }),
        filter(() => dataChanged || rawDataChanged),
        tap(value => this.saveDataWithService ? this.formService.setFormValues(value[1], this.componentId$(), this.saveInStorage, storageSaveOn, this.storageSaveOn()) : null),
        map<[FormValues<T, UserTypes>, FormValues<T, UserTypes>], ValueChanges<T, UserTypes>>(value => ({
          uiChange,
          dataChanged,
          rawDataChanged,
          firstUiChange: firstUiChange && uiChange,
          previous: value[0],
          current: value[1]
        })),
        tap((value: ValueChanges<T, UserTypes>) => {
          if (firstUiChange && uiChange) {
            setRootBeforeUserChange(this.form$(), value);
            firstUiChange = false;
          }
        }),
        tap((value: ValueChanges<T, UserTypes>) => setRootFormValueChanges(this.form$(), value)),
        tap((value: ValueChanges<T, UserTypes>) => this.valueChanged.emit(value)),
        takeUntilDestroyed(this.destroyRef)
      ) as Observable<ValueChanges<T, UserTypes>>;
  }


  private handleStatusChanges(): Observable<StatusChanges> {
    return this.form$().statusChanges
      .pipe(
        startWith(this.form$().status),
        tap(() => this.cdr.markForCheck()),
        tap(value => this._statusChanges$.set(value)),
        filter(() => this.rootForm),
        pairwise(),
        filter(value => value[0] !== value[1]),
        map(value => ({
          previous: value[0],
          current: value[1]
        })),
        tap(value => this.statusChanged.emit(value)),
        takeUntilDestroyed(this.destroyRef)
      );
  }


  private handleInvalidFieldsChanges(): Observable<unknown> {
    return this.form$().statusChanges
      .pipe(
        startWith(this.form$().status),
        tap(() => this.cdr.markForCheck()),
        debounceTime(0),
        map(value => {
          if (value === 'VALID') {
            return [];
          }
          const invalidControls: AbstractControl[] = this.findInvalidControls(this.form$());
          return invalidControls.map(control => ({
            control: control as FormControl,
            controlName: getName(control),
            label: getLabel(control),
          }))
        }),
        tap(value => this.invalidControls.emit(value)),
        tap(value => this._invalidControls$.set(value)),
        map(value => value.map(invalid => invalid.label)),
        tap(value => this.invalidFields.emit(value)),
        tap(value => this._invalidFields$.set(value)),
        takeUntilDestroyed(this.destroyRef)
      );
  }

  private findInvalidControls(group: FormGroup | FormArray): AbstractControl[] {
    let invalidControls: AbstractControl[] = [];

    if (group instanceof FormGroup) {
      Object.keys(group.controls).forEach(key => {
        const control = group.get(key);
        if (control instanceof FormGroup || control instanceof FormArray) {
          invalidControls = [...invalidControls, ...this.findInvalidControls(control)];
        } else if (control?.invalid) {
          invalidControls.push(control);
        }
      });
    } else {
      group.controls.forEach(control => {
        if (control instanceof FormGroup || control instanceof FormArray) {
          invalidControls = [...invalidControls, ...this.findInvalidControls(control)];
        } else if (control?.invalid) {
          invalidControls.push(control);
        }
      });
    }

    return invalidControls;
  }

  private getLabels(controls: AbstractControl[]): string[] {
    return controls.map(getLabel).filter(Boolean);
  }


  private handlePatchFormValueChanges(): Observable<FormValue<T, UserTypes>> {
    return this.formService.patchFormValueChanges
      .pipe(
        filter((value: {componentId: string, value: FormValue<T, UserTypes>}) => value.componentId === this.componentId$()),
        map((value: {componentId: string, value: FormValue<T, UserTypes>}) => value.value),
        tap(value => this.form$().patchValue(value as any)),
        takeUntilDestroyed(this.destroyRef)
      );
  }


  private handleEvents(): Observable<FormEvent<any, string, any>> {
    return this.formEventService.events
      .pipe(
        tap(event => this.eventEmitted.emit(event)),
        takeUntilDestroyed(this.destroyRef)
      );
  }


  private initForm() {
    if (!this.rootForm) {
      return;
    }
    const initialData: FormValue<T, UserTypes> | undefined = this.initialData$();
    const initialValue: FormValue<T, UserTypes> | undefined = this.saveDataWithService ? this.formService.getFormValues(this.componentId$())?.rawValue as FormValue<T, UserTypes> ?? initialData : initialData;
    this._form$.set(this.formService.getFormGroup(initialValue, this.initialDisabledState, this.initialValidators));
    if (!initialData) {
      this.initialData = this.formService.initialValue ?? this.formService.getFormGroup().getRawValue();
    }
    setRootFormInitialValue(this.form$(), this.initialData$() ?? {}); //read signal once again, not const initialData
  }


  private initClasses() {
    this.classes = [...this.initialClasses, ...this.classes];
  }


  private initClearForm() {
    if (!this.clearForm) {
      return;
    }
    this.clearForm
      .pipe(
        tap((clearObject) => clearObject?.options?.emitEvent !== false ? markAsUiChange(this.form$()) : null),
        tap(() => markAsResetChange(this.form$())),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(clearObject => {
        this.form$().reset(clearObject?.value ?? (this.clearFormWithInitialData ? this.initialData$() as any : this.formService.getFormGroup().getRawValue()), clearObject?.options);
        resetResetChange(this.form$());
      });
  }


  private initServiceComponentId() {
    if (!this.rootForm) {
      return;
    }
    this.formService.defaultComponentId = this._elementLocalName$();
  }
}




/**
 * ------------------------------------
 * Types
 * ------------------------------------
 */
export type FormValues<T, UserTypes> = { rawValue: FormRawValue<T>; value: FormValue<T, UserTypes> };
export type FormRawValue<T> = {
  [K in keyof T]
  : T[K] extends FormControl<infer U>
    ? U
    : T[K] extends FormArray<FormControl<infer U>>
      ? Array<U>
      : T[K] extends FormArray<FormGroup<infer U>>
        ? Array<FormRawValue<U>>
        : T[K] extends FormGroup<infer U>
          ? FormRawValue<U>
          : T[K]
}
export type FormValue<T, UserTypes> = RecursivePartial<FormRawValue<T>, UserTypes>;
export type FormDisabledState<T, UserTypes> = RecursivePartialBoolean<FormRawValue<T>, UserTypes>;
export type FormValidators<T, UserTypes> = RecursivePartialValidators<FormRawValue<T>, UserTypes>;


type AllowedTypes<UserTypes> = boolean | string | number | undefined | null | UserTypes;
type RecursivePartial<T, UserTypes> = {
  [P in keyof T]?:
    T[P] extends Array<infer U> ? Array<Value<U, UserTypes>> : Value<T[P], UserTypes>;
};
type Value<T, UserTypes> = T extends AllowedTypes<UserTypes> ? T : RecursivePartial<T, UserTypes>;


type RecursivePartialBoolean<T, UserTypes> = {
  [P in keyof T]?:
    T[P] extends Array<infer U> ? ArrayValueBoolean<U, UserTypes> : ValueBoolean<T[P], UserTypes>;
};
type ArrayValueBoolean<T, UserTypes> = T extends AllowedTypes<UserTypes> ? ValueBooleanFn : RecursivePartialBoolean<T, UserTypes>;
type ValueBoolean<T, UserTypes> = T extends AllowedTypes<UserTypes> ? ValueBooleanFn : RecursivePartialBoolean<T, UserTypes>;
export type ValueBooleanFn = (index?: number | null) => boolean;


type RecursivePartialValidators<T, UserTypes> = {
  [P in keyof T]?:
    T[P] extends Array<infer U> ? ArrayValueValidator<U, UserTypes> : ValueValidator<T[P], UserTypes>;
};
type ArrayValueValidator<T, UserTypes> = T extends AllowedTypes<UserTypes> ? ValueValidatorFn : RecursivePartialValidators<T, UserTypes>;
type ValueValidator<T, UserTypes> = T extends AllowedTypes<UserTypes> ? ValueValidatorFn : RecursivePartialValidators<T, UserTypes>;
export type ValueValidatorFn = (index?: number | null) => ValidatorFunctions;
export type ShowErrorsConditionFn<T extends { [K in keyof T]: AbstractControl }> = (data: ShowErrorsConditionFnData<T>) => boolean | ShowErrorsWithCustomAbstractControls;


/**
 * ------------------------------------
 * Interfaces
 * ------------------------------------
 */
export interface ValueChanges<T, UserTypes> {
  uiChange: boolean;
  dataChanged: boolean;
  rawDataChanged: boolean;
  firstUiChange: boolean;
  previous: FormValues<T, UserTypes>;
  current: FormValues<T, UserTypes>;
}

export interface StatusChanges {
  previous: FormControlStatus;
  current: FormControlStatus;
}

export interface ShowErrors<T extends { [K in keyof T]: AbstractControl }> {
  withCondition?: ShowErrorsConditionFn<T>; // shows errors when this function returns true or {show: true} - fn is fired on form value change and status change
  withValue?: boolean | ShowErrorsWithCustomAbstractControls; // shows errors when withValue = true or withValue.show = true
  checkOn?: Signal<unknown>[]; // additional signals to react to while checking withCondition or withValue
}
export interface ShowErrorsConditionFnData<T extends { [K in keyof T]: AbstractControl }> {
  form: FormGroup<T>;
  formIndex?: number;
}

export interface ShowErrorsWithCustomAbstractControls {
  show: boolean;
  applyTo: AbstractControl[];
}



export interface Form<T extends { [K in keyof T]: AbstractControl }, UserConfig, UserTypes> {
  /**
   * @Component({
   *   ...
   *   hostDirectives: [{
   *     directive: FormDirective,
   *     inputs: [],
   *     output: []
   *   }],
   *   providers: [formProviders(Form2Service)]
   * })
   *
   *   formDirective = inject(FormDirective);
   */
  formDirective: FormDirective<T, UserConfig, UserTypes>;
  getFormValue?: () => FormValues<T, UserTypes>;
  addValidators?: (
    control: AbstractControl,
    validators: ValidatorFn | ValidatorFn[],
    opts?: {
      onlySelf?: boolean;
      emitEvent?: boolean;
    }) => void;
}




/**
 * ------------------------------------
 * Functions
 * ------------------------------------
 */
export function formProviders<T extends Type<FormService<any, any, any>>>(service: T): Provider {
  return {
    provide: FormService,
    useExisting: service
  }
}


