import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';

/** A decorative Font Awesome icon in the text colour; an icon-only button labels itself. */
@Component({
  selector: 'app-icon',
  templateUrl: './icon.html',
  styleUrl: './icon.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Icon {
  readonly icon = input.required<IconDefinition>();

  protected readonly viewBox = computed(() => {
    const [width, height] = this.icon().icon;
    return `0 0 ${width} ${height}`;
  });
  protected readonly paths = computed(() => {
    const path = this.icon().icon[4];
    return typeof path === 'string' ? [path] : path;
  });
}
