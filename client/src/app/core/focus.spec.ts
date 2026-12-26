import { Component, ElementRef, Injector, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { focusFirstInvalid } from './focus';

@Component({
  template: `
    <input id="first" aria-invalid="false" />
    <input id="second" aria-invalid="true" />
    <input id="third" aria-invalid="true" />
  `,
})
class Host {
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly injector = inject(Injector);
}

describe('focusFirstInvalid', () => {
  it('focuses the first field marked invalid inside the host', async () => {
    const fixture = TestBed.createComponent(Host);
    document.body.appendChild(fixture.nativeElement);
    await fixture.whenStable();

    focusFirstInvalid(
      fixture.componentInstance.element.nativeElement,
      fixture.componentInstance.injector,
    );
    await fixture.whenStable();

    expect(document.activeElement?.id).toBe('second');
    fixture.nativeElement.remove();
  });

  it('leaves focus alone when no field is invalid', async () => {
    const fixture = TestBed.createComponent(Host);
    document.body.appendChild(fixture.nativeElement);
    const host: HTMLElement = fixture.nativeElement;
    host.querySelectorAll('input').forEach((input) => input.setAttribute('aria-invalid', 'false'));
    const before = document.activeElement;

    focusFirstInvalid(host, fixture.componentInstance.injector);
    await fixture.whenStable();

    expect(document.activeElement).toBe(before);
    fixture.nativeElement.remove();
  });
});
