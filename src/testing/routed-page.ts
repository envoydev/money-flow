import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app/app.routes';
import { authInterceptor } from '../app/core/auth/auth-interceptor';
import { aUser } from './api-fixtures';

/** Opens an address through the real routes and guards. */
export class RoutedPage {
  readonly #harness: RouterTestingHarness;
  readonly http: HttpTestingController;

  private constructor(harness: RouterTestingHarness, http: HttpTestingController) {
    this.#harness = harness;
    this.http = http;
  }

  static async open(url: string, signedIn: boolean): Promise<RoutedPage> {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter(routes),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const page = new RoutedPage(await RouterTestingHarness.create(), http);
    document.body.appendChild(page.#harness.fixture.nativeElement as HTMLElement);
    const navigation = page.#harness.navigateByUrl(url);
    await page.answerSession(signedIn);
    await navigation;
    return page;
  }

  get root(): HTMLElement {
    return this.#harness.fixture.nativeElement as HTMLElement;
  }

  get text(): string {
    return this.root.textContent.replace(/\s+/g, ' ').trim();
  }

  get alert(): string {
    return this.root.querySelector('[role="alert"]')?.textContent.trim() ?? '';
  }

  get status(): string {
    return this.root.querySelector('[role="status"]')?.textContent.trim() ?? '';
  }

  link(name: string): HTMLAnchorElement | undefined {
    return [...this.root.querySelectorAll('a')].find((a) => a.textContent.trim() === name);
  }

  async answerSession(signedIn: boolean): Promise<void> {
    const me = await vi.waitFor(() => this.http.expectOne('/api/auth/me'));
    if (signedIn) me.flush({ user: aUser() });
    else this.refuse(me, 401, 'unauthenticated');
  }

  refuse(
    request: ReturnType<HttpTestingController['expectOne']>,
    status: number,
    code: string,
    reason?: string,
  ): void {
    request.flush(
      { error: { code, message: 'ZZ-server words', reason } },
      { status, statusText: 'Refused' },
    );
  }

  async settled(check: () => void): Promise<void> {
    await vi.waitFor(() => {
      this.#harness.detectChanges();
      check();
    });
  }

  async submit(...values: readonly string[]): Promise<void> {
    this.root.querySelectorAll('input').forEach((input, index) => {
      input.value = values[index] ?? '';
      input.dispatchEvent(new Event('input'));
    });
    this.root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await this.#harness.fixture.whenStable();
    this.#harness.detectChanges();
  }

  close(): void {
    this.root.remove();
    this.http.verify();
    localStorage.clear();
  }
}
